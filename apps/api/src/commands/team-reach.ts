// Who may widen a switch at "sua equipe" (docs/permissions.md, "The team rule"). Such a switch
// reaches the people who share a team with its holder, so it grows without anybody touching the
// switch: when somebody joins one of the holder's teams, when the holder joins a team, and when the
// switch is given to somebody whose teams are large already.
//
// One rule for the three: nobody brings a person within somebody's switch at "sua equipe" unless
// they reach that person with that switch themself. It is the ceiling of profiles ("one gives only
// what one holds", `assertHoldsGrants`) read person by person. So two accounts, or two colleagues,
// never get together what neither has, and who does something everywhere (Gestor, with tasks and
// hours) still puts anybody in the team of someone who does it for their team. An administrator
// reaches everyone, and so do our own code paths.
//
// Deactivated people count, on both sides: reactivating someone asks nothing about teams.
import { grantsOfProfile, permissionsOfUser, teamMembers, users, type Tx } from '@rr/db';
import {
  AppError,
  can,
  holdsGrant,
  switchesAtTeam,
  reachesByKey,
  type Actor,
  type Grant,
  type PermissionHolder,
  type PermissionKey,
} from '@rr/shared';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { administratorOnlyGrant, permissionsOf } from './permissions.js';
import { personRelations } from './reach.js';

/** What a change to teams or profiles would do: these switches would newly reach these people. */
type Widening = { permissions: readonly PermissionKey[]; personIds: readonly string[] };

/** The first switch of `widening` with which the actor does not reach everyone in it, or null. */
async function firstBeyondOwnReach(
  tx: Tx,
  actor: Actor,
  holder: PermissionHolder,
  { permissions, personIds }: Widening,
): Promise<PermissionKey | null> {
  if (permissions.length === 0 || personIds.length === 0) return null;
  const relations = await personRelations(tx, actor, personIds);
  const reachesEveryone = (permission: PermissionKey) =>
    personIds.every((id) => can(holder, permission, { relation: relations.get(id) }));
  return permissions.find((permission) => !reachesEveryone(permission)) ?? null;
}

/** The people who share a team with any of `userIds`: whom their switches at the team reach. */
async function teammatesOf(tx: Tx, userIds: readonly string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const own = alias(teamMembers, 'own_membership');
  const rows = await tx
    .selectDistinct({ userId: teamMembers.userId })
    .from(own)
    .innerJoin(
      teamMembers,
      and(eq(teamMembers.teamId, own.teamId), ne(teamMembers.userId, own.userId)),
    )
    .where(inArray(own.userId, [...userIds]));
  return rows.map((row) => row.userId);
}

/** The switches at "sua equipe" that any of these people has, each once. */
async function teamSwitchesOf(tx: Tx, userIds: readonly string[]): Promise<PermissionKey[]> {
  if (userIds.length === 0) return [];
  const profiles = await tx
    .selectDistinct({ id: users.profileId })
    .from(users)
    .where(inArray(users.id, [...userIds]));
  const permissions = new Set<PermissionKey>();
  for (const { id } of profiles) {
    for (const permission of switchesAtTeam(holderOf(await grantsOfProfile(tx, id)))) {
      permissions.add(permission);
    }
  }
  return [...permissions];
}

/** Someone with exactly these grants, as `can` and its companions read a person. */
function holderOf(grants: readonly Grant[]): PermissionHolder {
  return {
    isAdministrator: false,
    permissions: grants.map((grant) => grant.key),
    reaches: reachesByKey(grants),
  };
}

/**
 * Throws `team_widens_others_reach` (403, `details.permission`) when `userId` joining the team would
 * bring them within the switches at "sua equipe" of the people in it, or those people within theirs,
 * beyond what the actor reaches with the same switch. People who share another team with `userId`
 * already are within reach as it is, so they do not count. Call it with the team locked.
 */
export async function assertJoinWidensWithinOwnReach(
  tx: Tx,
  actor: Actor,
  holder: PermissionHolder,
  teamId: string,
  userId: string,
): Promise<void> {
  if (holder.isAdministrator) return;
  const members = await tx
    .select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), ne(teamMembers.userId, userId)));
  const teammateIds = new Set(await teammatesOf(tx, [userId]));
  const newTeammateIds = members
    .map((member) => member.userId)
    .filter((memberId) => !teammateIds.has(memberId));

  const widenings: Widening[] = [
    { permissions: await teamSwitchesOf(tx, newTeammateIds), personIds: [userId] },
    { permissions: await teamSwitchesOf(tx, [userId]), personIds: newTeammateIds },
  ];
  for (const widening of widenings) {
    const permission = await firstBeyondOwnReach(tx, actor, holder, widening);
    if (permission !== null) throw new AppError('team_widens_others_reach', 403, { permission });
  }
}

/**
 * Throws `administrator_only` (403, naming the switch) when giving `grants` to these people would
 * make a switch at "sua equipe" reach somebody of their teams whom the actor does not reach with
 * it. Only what each person gains counts: a switch they have at their team or wider widens nothing.
 * For both ways of giving a switch: binding people to a profile, and editing the profile they have.
 */
export async function assertGrantsWidenWithinOwnReach(
  tx: Tx,
  actor: Actor,
  grants: readonly Grant[],
  userIds: readonly string[],
): Promise<void> {
  const atTeam = grants.filter((grant) => grant.reach === 'team');
  if (atTeam.length === 0) return;
  const holder = await permissionsOf(tx, actor);
  if (holder.isAdministrator) return;
  for (const userId of userIds) {
    const current = await permissionsOfUser(tx, actor.companyId, userId);
    const gained = atTeam.filter((grant) => current === null || !holdsGrant(current, grant));
    if (gained.length === 0) continue;
    const permission = await firstBeyondOwnReach(tx, actor, holder, {
      permissions: gained.map((grant) => grant.key),
      personIds: await teammatesOf(tx, [userId]),
    });
    if (permission === null) continue;
    throw administratorOnlyGrant(
      holder,
      permission,
      'Only an administrator gives a switch that reaches people of a team beyond their own reach',
    );
  }
}
