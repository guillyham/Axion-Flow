// Permission profiles (spec §23): creating, editing and deleting them, and binding people to
// them ("Vincular pessoas"). Every person has exactly one profile; the built-in Administrador
// (P.O.) has every permission, always, and is never edited or deleted; the company keeps at least
// one Administrador; nobody takes "Gerenciar perfis" away from their own profile.
//
// Who may see profiles is `canSeePermissionProfiles` (visibility, 404); who may change them is
// `people.manage_profiles`, and who may bind them `people.bind_profiles` (403).
import {
  assertCanSee,
  builtInProfileId,
  canSeePermissionProfiles,
  grantsOfProfile,
  isDuplicateEntryError,
  permissionProfileGrants,
  permissionProfiles,
  users,
  type Tx,
} from '@rr/db';
import {
  AppError,
  bindProfilePeopleBody,
  createPermissionProfileBody,
  expandPermissions,
  idInput,
  newId,
  permissionKeyList,
  updatePermissionProfileBody,
  type Actor,
  type BuiltInRole,
  type PermissionKey,
} from '@rr/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from './bus.js';
import { assertCan } from './permissions.js';

export type ProfileRow = typeof permissionProfiles.$inferSelect;

const NAME_TAKEN = 'A profile with this name already exists';

/** Runs a write that may hit the unique profile name, turning that into a `conflict`. */
async function withUniqueName(write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (error) {
    if (isDuplicateEntryError(error)) throw new AppError('conflict', 409, undefined, NAME_TAKEN);
    throw error;
  }
}

/** The switches, each once, in catalogue order: how grants are stored and logged. */
function inCatalogueOrder(keys: readonly PermissionKey[]): PermissionKey[] {
  return permissionKeyList.filter((key) => keys.includes(key));
}

const isAdministratorProfile = (profile: ProfileRow) => profile.builtInRole === 'admin';

function locked(message: string): AppError {
  return new AppError('profile_locked', 422, undefined, message);
}

/**
 * A profile of the actor's company, locked for update. One the actor may not see (no profiles at
 * all, or another company's), or none → `not_found`.
 */
async function lockVisibleProfile(tx: Tx, actor: Actor, profileId: string): Promise<ProfileRow> {
  if (!(await canSeePermissionProfiles(tx, actor))) throw new AppError('not_found', 404);
  const [profile] = await tx
    .select()
    .from(permissionProfiles)
    .where(
      and(eq(permissionProfiles.id, profileId), eq(permissionProfiles.companyId, actor.companyId)),
    )
    .for('update');
  if (!profile) throw new AppError('not_found', 404);
  return profile;
}

/** The switches a profile has on, Administrador's being every one. */
async function grantsOf(tx: Tx, profile: ProfileRow): Promise<PermissionKey[]> {
  const stored = await grantsOfProfile(tx, profile.id);
  return expandPermissions({
    isAdministrator: isAdministratorProfile(profile),
    permissions: stored as PermissionKey[],
  });
}

async function writeGrants(tx: Tx, profile: ProfileRow, grants: PermissionKey[], now: Date) {
  await tx.delete(permissionProfileGrants).where(eq(permissionProfileGrants.profileId, profile.id));
  if (grants.length === 0) return;
  await tx.insert(permissionProfileGrants).values(
    grants.map((permissionKey) => ({
      profileId: profile.id,
      companyId: profile.companyId,
      permissionKey,
      createdAt: now,
    })),
  );
}

/**
 * The profile a new person gets: `profileId` when given (one of the company's, else
 * `not_found`), otherwise the built-in profile of their role (spec §23).
 */
export async function profileForNewPerson(
  tx: Tx,
  actor: Actor,
  role: BuiltInRole,
  profileId: string | undefined,
): Promise<string> {
  if (profileId !== undefined) {
    const [profile] = await tx
      .select({ id: permissionProfiles.id })
      .from(permissionProfiles)
      .where(
        and(
          eq(permissionProfiles.id, profileId),
          eq(permissionProfiles.companyId, actor.companyId),
        ),
      );
    if (!profile) throw new AppError('not_found', 404);
    return profile.id;
  }
  const builtIn = await builtInProfileId(tx, actor.companyId, role);
  // Every company is created with its built-in profiles (companies.create, migration 0018).
  if (!builtIn) throw new Error(`Company ${actor.companyId} has no built-in ${role} profile`);
  return builtIn;
}

/**
 * Creates a profile ("+ Novo perfil", or "Copiar" with `copyOfProfileId`: it starts with that
 * profile's switches, Administrador's being every one). Input: `createPermissionProfileBody`.
 * A name the company already has → `conflict`. Emits `permission_profile.created`.
 */
export const createPermissionProfile = defineCommand({
  name: 'permissionProfiles.create',
  input: createPermissionProfileBody,
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    if (!(await canSeePermissionProfiles(tx, actor))) throw new AppError('not_found', 404);
    await assertCan(tx, actor, 'people.manage_profiles');

    let grants = inCatalogueOrder(input.grants ?? []);
    if (input.copyOfProfileId !== undefined) {
      const source = await lockVisibleProfile(tx, actor, input.copyOfProfileId);
      grants = await grantsOf(tx, source);
    }
    const profile: ProfileRow = {
      id: newId(),
      companyId: actor.companyId,
      name: input.name,
      description: input.description ?? '',
      builtInRole: null,
      isReadOnly: false,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await withUniqueName(() => tx.insert(permissionProfiles).values(profile));
    await writeGrants(tx, profile, grants, ctx.now);
    io.emit({
      type: 'permission_profile.created',
      entityType: 'permission_profile',
      entityId: profile.id,
      payload: {
        after: { name: profile.name, description: profile.description, grants, builtInRole: null },
        ...(input.copyOfProfileId === undefined ? {} : { copyOfProfileId: input.copyOfProfileId }),
      },
    });
    return profile;
  },
});

/**
 * Throws `own_profile_lockout` when the actor would take "Gerenciar perfis" away from the
 * profile they are bound to (spec §23: an admin cannot lock themselves out this way).
 */
async function assertKeepsOwnManagement(
  tx: Tx,
  actor: Actor,
  profile: ProfileRow,
  grants: PermissionKey[],
): Promise<void> {
  if (actor.kind !== 'user' || actor.userId === null) return;
  if (grants.includes('people.manage_profiles')) return;
  const [self] = await tx
    .select({ profileId: users.profileId })
    .from(users)
    .where(eq(users.id, actor.userId));
  if (self && self.profileId.toUpperCase() === profile.id.toUpperCase()) {
    throw new AppError('own_profile_lockout', 422);
  }
}

/**
 * Renames a profile, changes its description, or sets its switches (`grants`: the whole set that
 * is on). Input: `{ id, changes }`. It applies at once to everyone bound to it. The Administrador
 * profile → `profile_locked`; another profile's name → `conflict`. Emits
 * `permission_profile.updated` with only what changed (`grants` whole on both sides).
 */
export const updatePermissionProfile = defineCommand({
  name: 'permissionProfiles.update',
  input: z.strictObject({ id: idInput, changes: updatePermissionProfileBody }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const profile = await lockVisibleProfile(tx, actor, input.id);
    await assertCan(tx, actor, 'people.manage_profiles');
    if (isAdministratorProfile(profile) || profile.isReadOnly) {
      throw locked('Administrador has every permission and cannot be changed');
    }

    const { name, description } = input.changes;
    const currentGrants = await grantsOf(tx, profile);
    const nextGrants =
      input.changes.grants === undefined ? currentGrants : inCatalogueOrder(input.changes.grants);
    const before: { name?: string; description?: string; grants?: PermissionKey[] } = {};
    const after: typeof before = {};
    if (name !== undefined && name !== profile.name) {
      before.name = profile.name;
      after.name = name;
    }
    if (description !== undefined && description !== profile.description) {
      before.description = profile.description;
      after.description = description;
    }
    if (nextGrants.join() !== currentGrants.join()) {
      await assertKeepsOwnManagement(tx, actor, profile, nextGrants);
      before.grants = currentGrants;
      after.grants = nextGrants;
    }
    if (Object.keys(after).length === 0) return profile;

    const fields = {
      ...(after.name === undefined ? {} : { name: after.name }),
      ...(after.description === undefined ? {} : { description: after.description }),
      updatedAt: ctx.now,
    };
    await withUniqueName(() =>
      tx.update(permissionProfiles).set(fields).where(eq(permissionProfiles.id, profile.id)),
    );
    if (after.grants !== undefined) await writeGrants(tx, profile, after.grants, ctx.now);
    io.emit({
      type: 'permission_profile.updated',
      entityType: 'permission_profile',
      entityId: profile.id,
      payload: { before, after },
    });
    return { ...profile, ...fields };
  },
});

/**
 * Deletes a profile nobody is bound to. Input: `{ id }`. A built-in profile → `profile_locked`
 * (they are what new people and imported ones get); people still bound → `profile_in_use`, with
 * how many in `details.peopleCount`. Emits `permission_profile.deleted` with the profile as it was.
 */
export const deletePermissionProfile = defineCommand({
  name: 'permissionProfiles.delete',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const profile = await lockVisibleProfile(tx, actor, input.id);
    await assertCan(tx, actor, 'people.manage_profiles');
    if (profile.builtInRole !== null || profile.isReadOnly)
      throw locked('Fixed profiles cannot be deleted');

    const [bound] = await tx
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(eq(users.profileId, profile.id));
    const peopleCount = Number(bound?.count ?? 0);
    if (peopleCount > 0) throw new AppError('profile_in_use', 409, { peopleCount });

    const grants = await grantsOf(tx, profile);
    await tx.delete(permissionProfiles).where(eq(permissionProfiles.id, profile.id));
    io.emit({
      type: 'permission_profile.deleted',
      entityType: 'permission_profile',
      entityId: profile.id,
      payload: { before: { name: profile.name, description: profile.description, grants } },
    });
    return profile;
  },
});

/**
 * Throws `last_administrator` when moving `leaving` (people now on the Administrador profile)
 * would leave the company with nobody on it (spec §23). Locks everyone on it first, so two binds
 * at once cannot each move "the other" last one.
 */
export async function assertAdministratorRemains(
  tx: Tx,
  administratorProfileId: string,
  leaving: string[],
): Promise<void> {
  if (leaving.length === 0) return;
  const administrators = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.profileId, administratorProfileId),
        eq(users.isActive, true),
        eq(users.isBot, false),
      ),
    )
    .for('update');
  const leavingIds = new Set(leaving.map((id) => id.toUpperCase()));
  const remaining = administrators.filter((person) => !leavingIds.has(person.id.toUpperCase()));
  if (remaining.length === 0) throw new AppError('last_administrator', 422);
}

/** A person as binding them to a profile needs them. */
export type BindablePerson = Pick<typeof users.$inferSelect, 'id' | 'profileId' | 'role'>;

/**
 * Puts each person on `profile`. A built-in profile also sets the role it stands for, because
 * visibility.ts decides what a person sees by `users.role` (regression 2026-12-03: people bound to
 * Administrador kept 'member' and saw only their own boards). A custom profile has no role and
 * leaves it alone. Someone already on the profile with its role is skipped; someone on it with a
 * role left behind gets the role repaired. One `user.profile_assigned` per person changed, with
 * `role` on both sides when it changed. Returns the ids changed.
 */
export async function bindToProfile(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  profile: Pick<ProfileRow, 'id' | 'builtInRole'>,
  people: readonly BindablePerson[],
): Promise<string[]> {
  const changedIds: string[] = [];
  for (const person of people) {
    const role = profile.builtInRole ?? person.role;
    const isRoleChanging = role !== person.role;
    if (person.profileId === profile.id && !isRoleChanging) continue;

    await tx
      .update(users)
      .set({ profileId: profile.id, role, updatedAt: ctx.now })
      .where(eq(users.id, person.id));
    const before = isRoleChanging
      ? { profileId: person.profileId, role: person.role }
      : { profileId: person.profileId };
    const after = isRoleChanging ? { profileId: profile.id, role } : { profileId: profile.id };
    io.emit({
      type: 'user.profile_assigned',
      entityType: 'user',
      entityId: person.id,
      payload: { before, after },
    });
    changedIds.push(person.id);
  }
  return changedIds;
}

/**
 * Binds people to a profile ("Vincular pessoas"): each leaves the profile they had, since a person
 * has exactly one. Input: `{ profileId, userIds }`. A profile or person the actor cannot see →
 * `not_found`; moving the company's last active Administrador away → `last_administrator`.
 * Emits one `user.profile_assigned` per person who changed (see `bindToProfile`).
 */
export const bindProfilePeople = defineCommand({
  name: 'permissionProfiles.bindPeople',
  input: bindProfilePeopleBody.extend({ profileId: idInput }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const profile = await lockVisibleProfile(tx, actor, input.profileId);
    await assertCan(tx, actor, 'people.bind_profiles');
    for (const userId of input.userIds) await assertCanSee('user', tx, actor, userId);

    const people = await tx
      .select({ id: users.id, profileId: users.profileId, role: users.role })
      .from(users)
      .where(and(eq(users.companyId, actor.companyId), inArray(users.id, input.userIds)))
      .for('update');

    const administratorId = await builtInProfileId(tx, actor.companyId, 'admin');
    if (administratorId !== null && profile.id !== administratorId) {
      const leaving = people.filter((person) => person.profileId === administratorId);
      await assertAdministratorRemains(
        tx,
        administratorId,
        leaving.map((person) => person.id),
      );
    }

    const changedUserIds = await bindToProfile(tx, ctx, io, profile, people);
    return { profile, changedUserIds };
  },
});
