// Configurações › Usuários: editing a person (name, username, email, Meu perfil's fields,
// permission profile, teams) and deactivating or reactivating them. People are never deleted: tasks, time and history point
// at them, so a person who leaves is deactivated instead. A deactivated person cannot log in
// (auth/passwords.ts, auth/sessions.ts and the API tokens all check `is_active`) and the pickers
// leave them out, but every task and event keeps their name.
//
// Guard rules (user request 2026-11-29): nobody deactivates themself, and the company always
// keeps at least one active Administrador (the same `last_administrator` rule as Perfis, §23).
//
// Deactivating a person ends every one of their sessions (and so closes their live sockets) at
// once, so reactivating them later never brings an old session back. A new profile does the same
// (bindToProfile).

import {
  assertCanSee,
  builtInProfileId,
  duplicateEntryKey,
  permissionProfiles,
  teamMembers,
  users,
  type Tx,
} from '@rr/db';
import { AppError, idInput, updateUserBody, type Actor, type PermissionKey } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { revokeSessionsOf } from '../auth/session-revocation.js';
import { defineCommand, type CommandContext, type CommandIO } from './bus.js';
import { changedFields } from './changes.js';
import { assertAdministratorRemains, assertMayBind, bindToProfile } from './permission-profiles.js';
import { assertCan } from './permissions.js';
import { pickProfileFields, readProfileFields } from './profile-fields.js';
import {
  assertMayPutInTeam,
  deleteMembership,
  insertMembership,
  lockVisibleTeam,
  type TeamRow,
} from './teams.js';
import { takenError } from './users.js';

type Changes = z.output<typeof updateUserBody>;
type PersonRow = Pick<
  typeof users.$inferSelect,
  'id' | 'companyId' | 'username' | 'email' | 'name' | 'profileId' | 'role' | 'isActive'
>;

/**
 * The switches the changes need, by the fields sent (spec §23 "Pessoas"): sending a field asks
 * for its switch even when the value is the same, so the answer never depends on the data.
 */
function permissionsNeeded(changes: Changes): PermissionKey[] {
  const needed: PermissionKey[] = [];
  const edits = [
    changes.name,
    changes.username,
    changes.email,
    changes.teamIds,
    ...Object.values(pickProfileFields(changes)),
  ];
  if (edits.some((value) => value !== undefined)) needed.push('people.edit');
  if (changes.profileId !== undefined) needed.push('people.bind_profiles');
  if (changes.isActive !== undefined) needed.push('people.deactivate');
  return needed;
}

async function lockPerson(tx: Tx, actor: Actor, userId: string): Promise<PersonRow> {
  const [person] = await tx
    .select({
      id: users.id,
      companyId: users.companyId,
      username: users.username,
      email: users.email,
      name: users.name,
      profileId: users.profileId,
      role: users.role,
      isActive: users.isActive,
    })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.companyId, actor.companyId), eq(users.isBot, false)))
    .for('update');
  if (!person) throw new AppError('not_found', 404);
  return person;
}

/** Nobody deactivates themself; an active Administrador who leaves it must not be the last. */
async function assertGuardRules(tx: Tx, actor: Actor, person: PersonRow, changes: Changes) {
  const isDeactivating = changes.isActive === false && person.isActive;
  if (isDeactivating && actor.kind === 'user' && actor.userId === person.id) {
    throw new AppError('cannot_deactivate_self', 422);
  }

  const administratorId = await builtInProfileId(tx, actor.companyId, 'admin');
  if (administratorId === null || person.profileId !== administratorId || !person.isActive) return;
  const isLeavingProfile = changes.profileId !== undefined && changes.profileId !== administratorId;
  if (isDeactivating || isLeavingProfile) {
    await assertAdministratorRemains(tx, administratorId, [person.id]);
  }
}

/**
 * Name, username, email, active and Meu perfil's fields: one `user.updated` with what changed,
 * or nothing.
 */
async function writeFields(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  person: PersonRow,
  changes: Changes,
): Promise<void> {
  const { name, username, email, isActive } = changes;
  const current = { ...person, ...(await readProfileFields(tx, person.id)) };
  const wanted = { name, username, email, isActive, ...pickProfileFields(changes) };
  const { before, after, changed } = changedFields(current, wanted);
  if (!changed) return;
  try {
    await tx
      .update(users)
      .set({ ...after, updatedAt: ctx.now })
      .where(eq(users.id, person.id));
  } catch (error) {
    const takenKey = duplicateEntryKey(error);
    if (takenKey !== null) throw takenError(takenKey);
    throw error;
  }
  io.emit({
    type: 'user.updated',
    entityType: 'user',
    entityId: person.id,
    payload: { before, after },
  });
}

/**
 * Binds the person to one of the company's profiles, as Vincular pessoas does, by the same rules:
 * Administrador, one beyond the actor's own switches, or the actor's own profile, only by an
 * administrator (`assertMayBind`).
 */
async function assignProfile(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  person: PersonRow,
  profileId: string,
): Promise<void> {
  const [profile] = await tx
    .select({ id: permissionProfiles.id, builtInRole: permissionProfiles.builtInRole })
    .from(permissionProfiles)
    .where(
      and(eq(permissionProfiles.id, profileId), eq(permissionProfiles.companyId, person.companyId)),
    );
  if (!profile) throw new AppError('not_found', 404);
  await assertMayBind(tx, ctx.actor, profile, [person.id]);
  await bindToProfile(tx, ctx, io, profile, [person]);
}

/** The teams the person joins and leaves, locked. */
type TeamChanges = { joined: TeamRow[]; left: { team: TeamRow; isManager: boolean }[] };

/**
 * What putting the person in exactly `teamIds` changes; nothing when they were not sent. A team the
 * actor cannot see → `not_found`. Teams are locked in id order, so two edits at once cannot wait on
 * each other.
 */
async function lockTeamChanges(
  tx: Tx,
  actor: Actor,
  person: PersonRow,
  teamIds: readonly string[] | undefined,
): Promise<TeamChanges> {
  const teamChanges: TeamChanges = { joined: [], left: [] };
  if (teamIds === undefined) return teamChanges;
  const wanted = new Set(teamIds);
  const current = await tx
    .select({ teamId: teamMembers.teamId, isManager: teamMembers.isManager })
    .from(teamMembers)
    .where(eq(teamMembers.userId, person.id));
  const currentIds = new Set(current.map((membership) => membership.teamId));
  const touched = [...new Set([...wanted, ...currentIds])].sort();

  for (const teamId of touched) {
    const isWanted = wanted.has(teamId);
    const isMember = currentIds.has(teamId);
    if (isWanted === isMember) continue;
    const team = await lockVisibleTeam(tx, actor, teamId);
    if (isWanted) {
      teamChanges.joined.push(team);
      continue;
    }
    const membership = current.find((row) => row.teamId === teamId)!;
    teamChanges.left.push({ team, isManager: membership.isManager });
  }
  return teamChanges;
}

/**
 * Puts the person in these teams, with the same `team.member_added` Equipes writes and by its rule
 * (`assertMayPutInTeam`): 403 `cannot_add_self_to_team`, `team_widens_own_reach`,
 * `team_widens_others_reach` or `team_opens_unadministered_work`.
 */
async function joinTeams(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  person: PersonRow,
  joined: TeamChanges['joined'],
): Promise<void> {
  for (const team of joined) {
    await assertMayPutInTeam(tx, ctx.actor, team.id, person.id);
    await insertMembership(tx, ctx, io, team, {
      teamId: team.id,
      userId: person.id,
      isManager: false,
    });
  }
}

/** Takes the person off these teams, with the same `team.member_removed` Equipes writes. */
async function leaveTeams(
  tx: Tx,
  io: CommandIO,
  person: PersonRow,
  left: TeamChanges['left'],
): Promise<void> {
  for (const { team, isManager } of left) {
    await deleteMembership(tx, io, team, { userId: person.id, isManager });
  }
}

/**
 * The person's profile and teams. A switch at "sua equipe" ties the two (team-reach.ts), so the
 * order decides what each check sees. With a new profile, it is given once the old teams are left,
 * so they do not count, and before the new ones are joined, which then count its switches and not
 * the old profile's. With teams alone, the new ones are joined first: whoever shares the old team
 * with the person is no new teammate. Each order is one the actor could follow in separate saves.
 */
async function writeProfileAndTeams(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  person: PersonRow,
  { profileId, teamIds }: Changes,
): Promise<void> {
  const { joined, left } = await lockTeamChanges(tx, ctx.actor, person, teamIds);
  if (profileId === undefined) {
    await joinTeams(tx, ctx, io, person, joined);
    await leaveTeams(tx, io, person, left);
    return;
  }
  await leaveTeams(tx, io, person, left);
  await assignProfile(tx, ctx, io, person, profileId);
  await joinTeams(tx, ctx, io, person, joined);
}

/**
 * Changes a person. Input: `{ id, changes }` (`updateUserBody`). A person the actor cannot see,
 * or a profile or team that is not theirs → `not_found`; a missing switch → 403 naming it; a team
 * the actor may not put the person in → 403 (`assertMayPutInTeam`); a
 * username or email taken → `conflict`; deactivating oneself → `cannot_deactivate_self`; leaving
 * the company with no active Administrador → `last_administrator`; a profile only an
 * administrator may give (`assertMayBind`) → `administrator_only` (403). Returns the person's id.
 */
export const updateUser = defineCommand({
  name: 'users.update',
  input: z.strictObject({ id: idInput, changes: updateUserBody }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    if (actor.kind !== 'system' && actor.kind !== 'user') throw new AppError('forbidden', 403);
    await assertCanSee('user', tx, actor, input.id);
    for (const permission of permissionsNeeded(input.changes)) {
      await assertCan(tx, actor, permission, { personId: input.id });
    }

    const person = await lockPerson(tx, actor, input.id);
    const { changes } = input;
    await assertGuardRules(tx, actor, person, changes);
    await writeFields(tx, ctx, io, person, changes);
    if (changes.isActive === false && person.isActive) {
      await revokeSessionsOf(tx, ctx.now, io, person.id);
    }
    await writeProfileAndTeams(tx, ctx, io, person, changes);
    return { id: person.id };
  },
});
