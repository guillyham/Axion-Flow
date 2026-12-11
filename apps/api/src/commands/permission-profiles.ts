// Permission profiles (spec §23): creating, editing and deleting them, and binding people to
// them ("Vincular pessoas"). Every person has exactly one profile; the built-in Administrador
// (P.O.) has every permission, always, and is never edited or deleted; the company keeps at least
// one Administrador.
//
// Who may see profiles is `canSeePermissionProfiles` (visibility, 404); who may change them is
// `people.manage_profiles`, and who may bind them `people.bind_profiles` (403). Those switches can
// be delegated, so they never lead to Administrador (hardening 2026-12-07): only a company
// administrator binds anyone to Administrador, binds themself to any profile, changes their own
// profile, turns on a switch they do not hold themself, gives one a wider reach than their own, or
// binds anyone (a bot too) to a profile that holds such a switch or reach (403, `reason:
// 'administrator_only'`; the last three name the switch, `assertHoldsGrants`).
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
  holdsGrant,
  idInput,
  newId,
  NEW_PROFILE_GRANTS,
  permissionKeyList,
  reachesByKey,
  reachOf,
  REACHES,
  updatePermissionProfileBody,
  widestReach,
  type Actor,
  type BuiltInRole,
  type Grant,
  type PermissionHolder,
  type PermissionKey,
  type PermissionReach,
} from '@rr/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { revokeSessionsOf } from '../auth/session-revocation.js';
import { defineCommand, type CommandContext, type CommandIO } from './bus.js';
import {
  assertAdministrator,
  assertCan,
  assertHoldsGrants,
  isSetupAccount,
  permissionsOf,
} from './permissions.js';
import { assertGrantsWidenWithinOwnReach } from './team-reach.js';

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

/** Reaches by key, as the API takes them. */
type Reaches = Partial<Record<PermissionKey, PermissionReach>>;

/**
 * The grants for `keys`: each switch with a reach gets the one `requested` names, else
 * `fallback`'s; a switch without reaches gets none. In catalogue order.
 */
function grantsWithReaches(
  keys: readonly PermissionKey[],
  requested: Reaches,
  fallback: (key: PermissionKey) => PermissionReach | null,
): Grant[] {
  return inCatalogueOrder(keys).map((key) => {
    if (REACHES[key] === undefined) return { key, reach: null };
    return { key, reach: requested[key] ?? fallback(key) };
  });
}

/**
 * The reach a switch the actor turns on gets when none was sent: their own (Administrador: the
 * widest).
 */
function actorsOwnReach(holder: PermissionHolder): (key: PermissionKey) => PermissionReach | null {
  // A switch the actor lacks has no reach of theirs; the ceiling refuses it anyway.
  return (key) => reachOf(holder, key) ?? widestReach(key);
}

const keysOf = (grants: readonly Grant[]) => grants.map((grant) => grant.key);

/** Grants as events carry them: the keys, and the reaches when there is any. */
export function grantFields(grants: readonly Grant[]): {
  grants: PermissionKey[];
  reaches?: Reaches;
} {
  const reaches = reachesByKey(grants);
  return Object.keys(reaches).length === 0
    ? { grants: keysOf(grants) }
    : { grants: keysOf(grants), reaches };
}

const isAdministratorProfile = (profile: BindableProfile) => profile.builtInRole === 'admin';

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

/**
 * The switches a profile has on, in catalogue order, each with how far it reaches: a switch
 * stored without a reach is at its widest, and Administrador has every switch at its widest.
 */
async function grantsOf(tx: Tx, profile: BindableProfile): Promise<Grant[]> {
  if (isAdministratorProfile(profile)) {
    return permissionKeyList.map((key) => ({ key, reach: widestReach(key) }));
  }
  const stored = await grantsOfProfile(tx, profile.id);
  const storedReaches = reachesByKey(stored);
  return grantsWithReaches(keysOf(stored), storedReaches, widestReach);
}

/** Replaces the grants of a profile with `grants`, each with its reach. */
export async function writeGrants(
  tx: Tx,
  profile: Pick<ProfileRow, 'id' | 'companyId'>,
  grants: readonly Grant[],
  now: Date,
): Promise<void> {
  await tx.delete(permissionProfileGrants).where(eq(permissionProfileGrants.profileId, profile.id));
  if (grants.length === 0) return;
  await tx.insert(permissionProfileGrants).values(
    grants.map((grant) => ({
      profileId: profile.id,
      companyId: profile.companyId,
      permissionKey: grant.key,
      reach: grant.reach,
      createdAt: now,
    })),
  );
}

/** A profile as binding people to it needs it. */
export type BindableProfile = Pick<ProfileRow, 'id' | 'builtInRole'>;

/**
 * The profile a new person gets: `profileId` when given (one of the company's, else
 * `not_found`), otherwise the built-in profile of their role (spec §23).
 */
export async function newPersonProfile(
  tx: Tx,
  actor: Actor,
  role: BuiltInRole,
  profileId: string | undefined,
): Promise<BindableProfile> {
  if (profileId !== undefined) {
    const [profile] = await tx
      .select({ id: permissionProfiles.id, builtInRole: permissionProfiles.builtInRole })
      .from(permissionProfiles)
      .where(
        and(
          eq(permissionProfiles.id, profileId),
          eq(permissionProfiles.companyId, actor.companyId),
        ),
      );
    if (!profile) throw new AppError('not_found', 404);
    return profile;
  }
  const builtIn = await builtInProfileId(tx, actor.companyId, role);
  // Every company is created with its built-in profiles (companies.create, migration 0018).
  if (!builtIn) throw new Error(`Company ${actor.companyId} has no built-in ${role} profile`);
  return { id: builtIn, builtInRole: role };
}

/** The id of `newPersonProfile`, for callers that need only that. */
export async function profileForNewPerson(
  tx: Tx,
  actor: Actor,
  role: BuiltInRole,
  profileId: string | undefined,
): Promise<string> {
  return (await newPersonProfile(tx, actor, role, profileId)).id;
}

/**
 * Throws `administrator_only` unless the actor may put `userIds` (none for someone, or a bot, about
 * to be created) on `profile`. Binding anyone to Administrador, oneself to any profile, or anyone
 * to a profile with a switch or a reach the actor does not hold (`assertHoldsGrants`) is for an
 * administrator only. Otherwise a delegated "Vincular perfis" would reach Administrador, or two
 * people with it would raise each other. And a switch at "sua equipe" goes only to people whose
 * teams the actor reaches with it (`assertGrantsWidenWithinOwnReach`). Every way of giving a chosen
 * profile asks this. Asked whenever oneself is among the people sent, and for people already on the profile, so the answer
 * never depends on the data.
 */
export async function assertMayBind(
  tx: Tx,
  actor: Actor,
  profile: BindableProfile,
  userIds: readonly string[],
): Promise<void> {
  // The installer's admin exists to make the company's own administrator (initial-admin.ts), so
  // no profile is beyond it, though it holds only the people switches itself.
  const mayGiveAnyProfile = await isSetupAccount(tx, actor);
  if (isAdministratorProfile(profile) && !mayGiveAnyProfile) {
    await assertAdministrator(tx, actor, 'Only an administrator binds people to Administrador');
  }
  const selfId = actor.kind === 'user' ? actor.userId?.toUpperCase() : undefined;
  if (selfId !== undefined && userIds.some((id) => id.toUpperCase() === selfId)) {
    await assertAdministrator(tx, actor, 'Only an administrator changes their own profile');
  }
  if (mayGiveAnyProfile) return;
  const grants = await grantsOf(tx, profile);
  await assertHoldsGrants(
    tx,
    actor,
    grants,
    'Only an administrator gives a profile with a switch, or a reach, beyond their own',
  );
  await assertGrantsWidenWithinOwnReach(tx, actor, grants, userIds);
}

/**
 * Throws `administrator_only` unless the actor holds every switch in `grants` themself, each at
 * least as far as it reaches there (`assertHoldsGrants`), or "Gerenciar perfis" alone would hand
 * out every other switch at every reach.
 */
async function assertMayGrant(tx: Tx, actor: Actor, grants: readonly Grant[]): Promise<void> {
  await assertHoldsGrants(
    tx,
    actor,
    grants,
    'Only an administrator turns on a switch, or a reach, wider than their own',
  );
}

/**
 * Throws `administrator_only` when the actor is bound to `profile`: nobody but an administrator
 * changes their own profile (an administrator's own is Administrador, which nobody changes).
 */
async function assertNotOwnProfile(tx: Tx, actor: Actor, profile: ProfileRow): Promise<void> {
  if (actor.kind !== 'user' || actor.userId === null) return;
  const [self] = await tx
    .select({ profileId: users.profileId })
    .from(users)
    .where(eq(users.id, actor.userId));
  if (self && self.profileId.toUpperCase() === profile.id.toUpperCase()) {
    await assertAdministrator(tx, actor, 'Only an administrator changes their own profile');
  }
}

/** The ids of everyone bound to `profile`. */
async function peopleOnProfile(tx: Tx, profile: ProfileRow): Promise<string[]> {
  const people = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.profileId, profile.id), eq(users.companyId, profile.companyId)));
  return people.map((person) => person.id);
}

/**
 * The grants a new profile starts with: a copy's, the switches sent (each at the reach sent, else
 * the actor's own), or with nothing sent `NEW_PROFILE_GRANTS`, less any line the actor does not
 * hold: they chose none of those, so the default never trips the ceiling.
 */
async function startingGrants(
  tx: Tx,
  actor: Actor,
  input: z.infer<typeof createPermissionProfileBody>,
): Promise<Grant[]> {
  if (input.copyOfProfileId !== undefined) {
    const source = await lockVisibleProfile(tx, actor, input.copyOfProfileId);
    return grantsOf(tx, source);
  }
  const holder = await permissionsOf(tx, actor);
  if (input.grants === undefined) {
    return NEW_PROFILE_GRANTS.filter((grant) => holdsGrant(holder, grant));
  }
  return grantsWithReaches(input.grants, input.reaches ?? {}, actorsOwnReach(holder));
}

/**
 * Creates a profile ("+ Novo perfil", or "Copiar" with `copyOfProfileId`: it starts with that
 * profile's switches and reaches, Administrador's being every one at its widest). Input:
 * `createPermissionProfileBody`. A name the company already has → `conflict`. Emits
 * `permission_profile.created`.
 */
export const createPermissionProfile = defineCommand({
  name: 'permissionProfiles.create',
  input: createPermissionProfileBody,
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    if (!(await canSeePermissionProfiles(tx, actor))) throw new AppError('not_found', 404);
    await assertCan(tx, actor, 'people.manage_profiles');

    const grants = await startingGrants(tx, actor, input);
    await assertMayGrant(tx, actor, grants);
    const profile: ProfileRow = {
      id: newId(),
      companyId: actor.companyId,
      name: input.name,
      description: input.description ?? '',
      builtInRole: null,
      isReadOnly: false,
      hasReaches: true,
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
        after: {
          name: profile.name,
          description: profile.description,
          ...grantFields(grants),
          builtInRole: null,
        },
        ...(input.copyOfProfileId === undefined ? {} : { copyOfProfileId: input.copyOfProfileId }),
      },
    });
    return profile;
  },
});

/**
 * The grants after an edit: the keys sent (else the current ones), each switch with a reach at the
 * reach sent, else the one it has now, else (newly on) the actor's own.
 */
function editedGrants(
  current: readonly Grant[],
  changes: z.infer<typeof updatePermissionProfileBody>,
  holder: PermissionHolder,
): Grant[] {
  const currentReaches = reachesByKey(current);
  const ownReach = actorsOwnReach(holder);
  return grantsWithReaches(
    changes.grants ?? keysOf(current),
    changes.reaches ?? {},
    (key) => currentReaches[key] ?? ownReach(key),
  );
}

/** The grants of `next` that `current` does not have, or has at another reach. */
function grantsChanged(current: readonly Grant[], next: readonly Grant[]): Grant[] {
  return next.filter(
    (grant) => !current.some((had) => had.key === grant.key && had.reach === grant.reach),
  );
}

const sameReaches = (a: Reaches, b: Reaches) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/**
 * Renames a profile, changes its description, or sets its switches (`grants`: the whole set that
 * is on; `reaches`: how far those with a reach go, see `editedGrants`). Input: `{ id, changes }`.
 * It applies at once to everyone bound to it. The Administrador profile → `profile_locked`;
 * another profile's name → `conflict`; the actor's own profile, or a switch turned on or a reach
 * set that the actor does not hold that far, or that would reach people of a bound person's team
 * beyond the actor's own reach, without being an administrator → `administrator_only` (403). Emits `permission_profile.updated` with only what changed
 * (`grants` and `reaches` each whole on both sides).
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
    await assertNotOwnProfile(tx, actor, profile);

    const { name, description } = input.changes;
    const currentGrants = await grantsOf(tx, profile);
    const holder = await permissionsOf(tx, actor);
    const nextGrants = editedGrants(currentGrants, input.changes, holder);
    const before: {
      name?: string;
      description?: string;
      grants?: PermissionKey[];
      reaches?: Reaches;
    } = {};
    const after: typeof before = {};
    if (name !== undefined && name !== profile.name) {
      before.name = profile.name;
      after.name = name;
    }
    if (description !== undefined && description !== profile.description) {
      before.description = profile.description;
      after.description = description;
    }
    const changedGrants = grantsChanged(currentGrants, nextGrants);
    if (keysOf(nextGrants).join() !== keysOf(currentGrants).join()) {
      before.grants = keysOf(currentGrants);
      after.grants = keysOf(nextGrants);
    }
    const currentReaches = reachesByKey(currentGrants);
    const nextReaches = reachesByKey(nextGrants);
    if (!sameReaches(currentReaches, nextReaches)) {
      before.reaches = currentReaches;
      after.reaches = nextReaches;
    }
    await assertMayGrant(tx, actor, changedGrants);
    await assertGrantsWidenWithinOwnReach(
      tx,
      actor,
      changedGrants,
      await peopleOnProfile(tx, profile),
    );
    if (Object.keys(after).length === 0) return profile;

    const fields = {
      ...(after.name === undefined ? {} : { name: after.name }),
      ...(after.description === undefined ? {} : { description: after.description }),
      updatedAt: ctx.now,
    };
    await withUniqueName(() =>
      tx.update(permissionProfiles).set(fields).where(eq(permissionProfiles.id, profile.id)),
    );
    if (after.grants !== undefined || after.reaches !== undefined) {
      await writeGrants(tx, profile, nextGrants, ctx.now);
    }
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
      payload: {
        before: { name: profile.name, description: profile.description, ...grantFields(grants) },
      },
    });
    return profile;
  },
});

/**
 * Throws `last_administrator` when moving `leaving` (people now on the Administrador profile)
 * would leave the company with nobody on it (spec §23). Locks everyone on it first, so two binds
 * at once cannot each move "the other" last one. Bots and the installer's setup account do not
 * count: they are on the profile without its powers (`permissionsOfUser`), so neither can be the
 * administrator who remains.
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
        eq(users.isSetupAccount, false),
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
 * The role a person has on `profile`, so that `users.role` always agrees with the profile: a
 * built-in profile sets the role it stands for (regression 2026-12-03: people bound to
 * Administrador kept 'member' and saw only their own boards); a custom profile keeps the role,
 * which still decides between manager, member and guest in visibility.ts, except `admin`, which
 * becomes `member`: the `admin` role belongs to the Administrador profile only (hardening
 * 2026-12-07: an administrator moved to a custom profile kept the role and its reach).
 */
export function roleOnProfile(
  profile: Pick<ProfileRow, 'builtInRole'>,
  currentRole: BuiltInRole,
): BuiltInRole {
  if (profile.builtInRole !== null) return profile.builtInRole;
  return currentRole === 'admin' ? 'member' : currentRole;
}

/**
 * Puts each person on `profile`, with the role `roleOnProfile` gives. Someone already on the
 * profile with that role is skipped; someone on it with a role left behind gets the role
 * repaired. One `user.profile_assigned` per person changed, with `role` on both sides when it
 * changed. Every person changed is signed out everywhere (their sessions end, which closes their
 * live sockets at once), so nothing keeps acting with what the old profile allowed (security
 * hardening 2026-12-07). Returns the ids changed. Who may bind is the caller's to check
 * (`assertMayBind`).
 */
export async function bindToProfile(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  profile: BindableProfile,
  people: readonly BindablePerson[],
): Promise<string[]> {
  const changedIds: string[] = [];
  for (const person of people) {
    const role = roleOnProfile(profile, person.role);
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
    await revokeSessionsOf(tx, ctx.now, io, person.id);
    changedIds.push(person.id);
  }
  return changedIds;
}

/**
 * Binds people to a profile ("Vincular pessoas"): each leaves the profile they had, since a person
 * has exactly one. Input: `{ profileId, userIds }`. A profile or person the actor cannot see →
 * `not_found`; moving the company's last active Administrador away → `last_administrator`;
 * Administrador, a profile beyond the actor's own switches or reaches, or oneself among the people,
 * without being an administrator → `administrator_only` (403, `assertMayBind`). Emits one `user.profile_assigned` per person who changed (see
 * `bindToProfile`).
 */
export const bindProfilePeople = defineCommand({
  name: 'permissionProfiles.bindPeople',
  input: bindProfilePeopleBody.extend({ profileId: idInput }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    const profile = await lockVisibleProfile(tx, actor, input.profileId);
    await assertCan(tx, actor, 'people.bind_profiles');
    for (const userId of input.userIds) await assertCanSee('user', tx, actor, userId);
    await assertMayBind(tx, actor, profile, input.userIds);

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
