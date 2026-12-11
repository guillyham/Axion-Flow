// Teams: created, renamed, archived, locked and deleted, and their people added and taken off.
// The Configurações panel's Equipes tab uses all of these.
//
// Spec §24 archives teams instead of deleting them, so boards keep their team. Deleting came later,
// asked for by the users, and only for a team with no task on any of its boards: nothing anybody
// worked on loses its team. Its boards stay, closed to it.
import {
  administersEverythingTeamOpens,
  assertCanSee,
  boards,
  boardTeams,
  projectViewerTeams,
  tasks,
  teamMembers,
  teams,
  users,
  type Db,
  type Tx,
} from '@rr/db';
import {
  addTeamMemberBody,
  AppError,
  createTeamBody,
  hasTeamReach,
  idInput,
  newId,
  updateTeamBody,
  type Actor,
  type PermissionHolder,
} from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { defineCommand, type CommandContext, type CommandIO } from './bus.js';
import { changedFields } from './changes.js';
import { assertCan, permissionsOf } from './permissions.js';
import { projectsChosenForTeam } from './project-viewers.js';
import { assertJoinWidensWithinOwnReach } from './team-reach.js';

export type TeamRow = typeof teams.$inferSelect;

/**
 * The team the actor can see, locked. The team is the entity of its member events: locking it
 * puts them in order, and makes membership checks safe against a second request doing the same.
 * A team the actor cannot see, or that does not exist → `not_found`.
 */
export async function lockVisibleTeam(tx: Tx, actor: Actor, teamId: string): Promise<TeamRow> {
  await assertCanSee('team', tx, actor, teamId);
  const [team] = await tx
    .select()
    .from(teams)
    .where(and(eq(teams.id, teamId), eq(teams.companyId, actor.companyId)))
    .for('update');
  if (!team) throw new AppError('not_found', 404);
  return team;
}

/**
 * Which of `teamIds` the actor may not add people to, whoever they are: their own teams, when a
 * switch of their profile (`holder`) reaches only their team. The people of those teams are whom
 * that switch reaches, so adding one would widen it. What Equipes and Usuários leave out.
 */
export async function teamsWideningOwnReach(
  db: Db | Tx,
  actor: Actor,
  holder: PermissionHolder,
  teamIds: readonly string[],
): Promise<Set<string>> {
  if (actor.kind !== 'user' || actor.userId === null) return new Set();
  if (teamIds.length === 0 || !hasTeamReach(holder)) return new Set();
  const own = await db
    .select({ teamId: teamMembers.teamId })
    .from(teamMembers)
    .where(and(eq(teamMembers.userId, actor.userId), inArray(teamMembers.teamId, [...teamIds])));
  return new Set(own.map((membership) => membership.teamId));
}

/**
 * Who may put `userId` in the team (owner decision, 2026-12-07). A team opens its boards and its
 * chosen projects to its people, so the switch to manage teams alone would let anybody open any
 * board past its admins, or a hidden project, by joining its team. So:
 * - an Administrador may put anybody in any team;
 * - nobody else puts themself in a team → `cannot_add_self_to_team`;
 * - nobody else puts a person in a team they are in themself, while a switch of theirs reaches only
 *   their team (owner decision, 2026-12-10) → `team_widens_own_reach`;
 * - anybody else needs to administer every board and project the team opens
 *   (`administersEverythingTeamOpens`) → otherwise `team_opens_unadministered_work`;
 * - and may not bring anybody within somebody else's switch at "sua equipe" whom they do not reach
 *   with that switch themself (`assertJoinWidensWithinOwnReach`) → `team_widens_others_reach`.
 * The team is visible to the actor here, so these are 403s that say why, not 404s.
 */
export async function assertMayPutInTeam(
  tx: Tx,
  actor: Actor,
  teamId: string,
  userId: string,
): Promise<void> {
  const holder = await permissionsOf(tx, actor);
  if (holder.isAdministrator) return;
  if (actor.kind === 'user' && actor.userId === userId) {
    throw new AppError('cannot_add_self_to_team', 403);
  }
  if ((await teamsWideningOwnReach(tx, actor, holder, [teamId])).has(teamId)) {
    throw new AppError('team_widens_own_reach', 403);
  }
  if (!(await administersEverythingTeamOpens(tx, actor, teamId))) {
    throw new AppError('team_opens_unadministered_work', 403);
  }
  await assertJoinWidensWithinOwnReach(tx, actor, holder, teamId, userId);
}

/** Creates a team, with nobody in it, in the actor's company. Input: `{ name }`. */
export const createTeam = defineCommand({
  name: 'teams.create',
  input: createTeamBody,
  async run(tx, ctx, input, io) {
    await assertCan(tx, ctx.actor, 'lists.teams');

    const fields = { name: input.name, isArchived: false };
    const team: TeamRow = {
      id: newId(),
      companyId: ctx.actor.companyId,
      ...fields,
      isLocked: false,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    await tx.insert(teams).values(team);
    io.emit({
      type: 'team.created',
      entityType: 'team',
      entityId: team.id,
      payload: { after: fields },
    });
    return team;
  },
});

/**
 * Renames, archives, restores, locks or unlocks a team. Input: `{ id, changes: { name?,
 * isArchived?, isLocked? } }`. An archived team keeps its people and its boards, which still give
 * access as before; only the lists to choose a team from leave it out. A locked team's boards take
 * nothing new (see board-lock.ts). Emits `team.updated` with only what changed.
 */
export const updateTeam = defineCommand({
  name: 'teams.update',
  input: z.strictObject({ id: idInput, changes: updateTeamBody }),
  async run(tx, ctx, input, io) {
    await assertCan(tx, ctx.actor, 'lists.teams');
    const team = await lockVisibleTeam(tx, ctx.actor, input.id);

    const { before, after, changed } = changedFields(team, input.changes);
    if (!changed) return team;

    await tx
      .update(teams)
      .set({ ...after, updatedAt: ctx.now })
      .where(eq(teams.id, team.id));
    io.emit({
      type: 'team.updated',
      entityType: 'team',
      entityId: team.id,
      payload: { before, after },
    });
    return { ...team, ...after, updatedAt: ctx.now };
  },
});

/**
 * Puts a user in a team. Input: `{ teamId, userId, isManager? = false }`. A team or a user the
 * actor cannot see (another company's, for one) → `not_found`; somebody already in the team →
 * `AppError('conflict', 409)`; who may put whom in a team: `assertMayPutInTeam` (403s).
 */
export const addTeamMember = defineCommand({
  name: 'teams.addMember',
  input: addTeamMemberBody.extend({ teamId: idInput }),
  async run(tx, ctx, input, io) {
    const { actor } = ctx;
    await assertCan(tx, actor, 'lists.teams');
    const team = await lockVisibleTeam(tx, actor, input.teamId);
    await assertCanSee('user', tx, actor, input.userId);
    await assertMayPutInTeam(tx, actor, team.id, input.userId);

    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, input.userId),
          eq(users.companyId, actor.companyId),
          eq(users.isBot, false),
        ),
      );
    if (!user) throw new AppError('not_found', 404);

    const [existing] = await tx
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, team.id), eq(teamMembers.userId, user.id)));
    if (existing) {
      throw new AppError('conflict', 409, undefined, 'This user is already in the team');
    }

    const member = { teamId: team.id, userId: user.id, isManager: input.isManager };
    await insertMembership(tx, ctx, io, team, member);
    return member;
  },
});

type Membership = { teamId: string; userId: string; isManager: boolean };

/**
 * Writes a membership of a locked team and its `team.member_added`. Shared by Adicionar here and
 * by Configurações › Usuários, which sets a person's teams (commands/users.ts).
 */
export async function insertMembership(
  tx: Tx,
  ctx: CommandContext,
  io: CommandIO,
  team: TeamRow,
  member: Membership,
): Promise<void> {
  await tx.insert(teamMembers).values({
    ...member,
    companyId: team.companyId,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  });
  io.emit({
    type: 'team.member_added',
    entityType: 'team',
    entityId: team.id,
    payload: { after: { userId: member.userId, isManager: member.isManager } },
  });
}

/** Deletes a membership of a locked team and writes its `team.member_removed`. */
export async function deleteMembership(
  tx: Tx,
  io: CommandIO,
  team: TeamRow,
  membership: Omit<Membership, 'teamId'>,
): Promise<void> {
  await tx
    .delete(teamMembers)
    .where(and(eq(teamMembers.teamId, team.id), eq(teamMembers.userId, membership.userId)));
  io.emit({
    type: 'team.member_removed',
    entityType: 'team',
    entityId: team.id,
    payload: { before: membership },
  });
}

/**
 * Takes somebody off a team. Input: `{ teamId, userId }`. A team the actor cannot see, or a
 * person who is not in it → `not_found`. Emits `team.member_removed` with the membership.
 */
export const removeTeamMember = defineCommand({
  name: 'teams.removeMember',
  input: z.strictObject({ teamId: idInput, userId: idInput }),
  async run(tx, ctx, input, io) {
    await assertCan(tx, ctx.actor, 'lists.teams');
    const team = await lockVisibleTeam(tx, ctx.actor, input.teamId);

    const [membership] = await tx
      .select({ userId: teamMembers.userId, isManager: teamMembers.isManager })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, team.id), eq(teamMembers.userId, input.userId)));
    if (!membership) throw new AppError('not_found', 404);

    await deleteMembership(tx, io, team, membership);
    return membership;
  },
});

/** The boards open to the team, by name, locked for update: deleting the team closes them to it. */
async function lockBoardsOfTeam(tx: Tx, teamId: string) {
  return tx
    .select({ boardId: boards.id, name: boards.name })
    .from(boardTeams)
    .innerJoin(boards, eq(boards.id, boardTeams.boardId))
    .where(eq(boardTeams.teamId, teamId))
    .orderBy(asc(boards.name), asc(boards.id))
    .for('update');
}

/** The team's people, by name, as `team.deleted` keeps them. */
async function membersByName(tx: Tx, teamId: string) {
  return tx
    .select({ userId: users.id, name: users.name, isManager: teamMembers.isManager })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(eq(teamMembers.teamId, teamId))
    .orderBy(asc(users.name), asc(users.id));
}

/** Whether any board open to the team holds a task (delivered, or out of anyone's sight, too). */
async function teamHasTasks(tx: Tx, teamId: string): Promise<boolean> {
  const [task] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .innerJoin(boardTeams, eq(boardTeams.boardId, tasks.boardId))
    .where(eq(boardTeams.teamId, teamId))
    .limit(1);
  return task !== undefined;
}

/**
 * Takes the team off the projects it was chosen to see (Configurações › Visibilidade), one
 * `project.updated` each: its people then see those projects only if chosen another way.
 */
async function takeTeamOffProjects(tx: Tx, io: CommandIO, teamId: string) {
  for (const project of await projectsChosenForTeam(tx, teamId)) {
    await tx
      .delete(projectViewerTeams)
      .where(
        and(
          eq(projectViewerTeams.projectId, project.projectId),
          eq(projectViewerTeams.teamId, teamId),
        ),
      );
    io.emit({
      type: 'project.updated',
      entityType: 'project',
      entityId: project.projectId,
      payload: {
        before: { viewerTeamIds: project.viewerTeamIds },
        after: { viewerTeamIds: project.viewerTeamIds.filter((id) => id !== teamId) },
      },
    });
  }
}

/**
 * Deletes a team that has no task on any of its boards. Input: `{ id }`. A team with any task →
 * `conflict`: move or delete them first. Its boards stay, closed to it (one `board.team_removed`
 * each); its memberships go with it. Emits `team.deleted` with a snapshot of both.
 */
export const deleteTeam = defineCommand({
  name: 'teams.delete',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io) {
    await assertCan(tx, ctx.actor, 'lists.teams');
    await assertCanSee('team', tx, ctx.actor, input.id);
    // Boards before the team: the lock order every task write follows (board, then team).
    await lockBoardsOfTeam(tx, input.id);
    const team = await lockVisibleTeam(tx, ctx.actor, input.id);
    // Read again under the team's lock: a board that joined meanwhile is in this list.
    const teamBoards = await lockBoardsOfTeam(tx, team.id);

    if (await teamHasTasks(tx, team.id)) {
      throw new AppError(
        'conflict',
        409,
        undefined,
        'This team still has tasks on its boards: move or delete them first',
      );
    }

    const members = await membersByName(tx, team.id);
    for (const board of teamBoards) {
      await tx
        .delete(boardTeams)
        .where(and(eq(boardTeams.boardId, board.boardId), eq(boardTeams.teamId, team.id)));
      io.emit({
        type: 'board.team_removed',
        entityType: 'board',
        entityId: board.boardId,
        payload: { before: { teamId: team.id } },
      });
    }
    await takeTeamOffProjects(tx, io, team.id);
    await tx.delete(teams).where(eq(teams.id, team.id));
    io.emit({
      type: 'team.deleted',
      entityType: 'team',
      entityId: team.id,
      payload: {
        before: { name: team.name, isArchived: team.isArchived, isLocked: team.isLocked },
        snapshot: { members, boards: teamBoards },
      },
    });
  },
});
