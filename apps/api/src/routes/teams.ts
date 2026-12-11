// `/teams`: the company's teams and their people; the Configurações panel's Equipes tab.
import { boardTeams, tasks, teamMembers, teams, visibleTeamIds, type Db } from '@rr/db';
import {
  addedTeamMemberResponse,
  addTeamMemberBody,
  can,
  createTeamBody,
  idParams,
  OVERVIEW_LISTS,
  overviewTaskListResponse,
  pageOf,
  pageQuery,
  teamMemberParams,
  teamOverviewCapacityResponse,
  teamOverviewPeopleResponse,
  teamOverviewResponse,
  teamOverviewTasksResponse,
  teamResponse,
  updateTeamBody,
  type TeamResponse,
} from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { executeCommand } from '../commands/bus.js';
import {
  addTeamMember,
  createTeam,
  deleteTeam,
  removeTeamMember,
  teamsWideningOwnReach,
  updateTeam,
  type TeamRow,
} from '../commands/teams.js';
import { permissionsOf } from '../commands/permissions.js';
import { errorResponse } from '../http/errors.js';
import { afterCursor, pageResponse, parsePage } from '../http/pagination.js';
import {
  readTeamOverview,
  readTeamOverviewCapacity,
  readTeamOverviewList,
  readTeamOverviewPeople,
  readTeamOverviewTasks,
} from './team-overview-read.js';

function toResponse(
  team: Omit<TeamRow, 'companyId'>,
  members: TeamResponse['members'],
): TeamResponse {
  return {
    id: team.id,
    name: team.name,
    isArchived: team.isArchived,
    isLocked: team.isLocked,
    members,
    createdAt: team.createdAt.toISOString(),
    updatedAt: team.updatedAt.toISOString(),
  };
}

/**
 * Which of `teamIds` have a task on any of their boards. Only told to those who may manage teams (`lists.teams`)
 * (Apagar needs it): to anybody else it would hint at tasks on boards they cannot see.
 */
async function teamsWithTasks(db: Db, teamIds: string[]): Promise<Set<string>> {
  if (teamIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ teamId: boardTeams.teamId })
    .from(tasks)
    .innerJoin(boardTeams, eq(boardTeams.boardId, tasks.boardId))
    .where(inArray(boardTeams.teamId, teamIds));
  return new Set(rows.map((row) => row.teamId));
}

/** One team's people, oldest membership first. */
async function membersOfTeam(db: Db, teamId: string): Promise<TeamResponse['members']> {
  return db
    .select({ userId: teamMembers.userId, isManager: teamMembers.isManager })
    .from(teamMembers)
    .where(eq(teamMembers.teamId, teamId))
    .orderBy(teamMembers.createdAt, teamMembers.userId);
}

export const teamRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // The teams the actor can see, by name, each with its members: every team of the company;
  // a guest only the teams it is in.
  app.get(
    '/teams',
    {
      schema: {
        querystring: pageQuery,
        response: { 200: pageOf(teamResponse), 400: errorResponse, 401: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { limit, cursor } = parsePage(request.query);
      const rows = await db
        .select({
          id: teams.id,
          name: teams.name,
          isArchived: teams.isArchived,
          isLocked: teams.isLocked,
          createdAt: teams.createdAt,
          updatedAt: teams.updatedAt,
        })
        .from(teams)
        .where(
          and(
            inArray(teams.id, visibleTeamIds(db, actor)),
            afterCursor(teams.name, teams.id, cursor),
          ),
        )
        .orderBy(teams.name, teams.id)
        .limit(limit + 1);

      // One more query for the members of the whole page, oldest membership first.
      const membersOf = new Map<string, TeamResponse['members']>();
      if (rows.length > 0) {
        const memberRows = await db
          .select({
            teamId: teamMembers.teamId,
            userId: teamMembers.userId,
            isManager: teamMembers.isManager,
          })
          .from(teamMembers)
          .where(
            inArray(
              teamMembers.teamId,
              rows.map((team) => team.id),
            ),
          )
          .orderBy(teamMembers.createdAt, teamMembers.userId);
        for (const { teamId, userId, isManager } of memberRows) {
          const members = membersOf.get(teamId) ?? [];
          members.push({ userId, isManager });
          membersOf.set(teamId, members);
        }
      }
      const teamIds = rows.map((team) => team.id);
      const holder = await permissionsOf(db, actor);
      const withTasks = can(holder, 'lists.teams') ? await teamsWithTasks(db, teamIds) : undefined;
      const widening = await teamsWideningOwnReach(db, actor, holder, teamIds);
      const withHints = (team: TeamResponse): TeamResponse => ({
        ...team,
        ...(withTasks ? { hasTasks: withTasks.has(team.id) } : {}),
        addingPeopleWidensOwnReach: widening.has(team.id),
      });
      return pageResponse(
        rows.map((team) => withHints(toResponse(team, membersOf.get(team.id) ?? []))),
        limit,
        (team) => team.name,
      );
    },
  );

  // The top bar's Equipes (spec §18): per team, per person, what they are on and their tasks.
  // Read-only; counts only tasks the actor can see.
  app.get(
    '/teams/overview',
    { schema: { response: { 200: teamOverviewResponse, 401: errorResponse } } },
    async (request) => readTeamOverview(db, requireActor(request), now()),
  );

  // The same overview in parts, so Equipes draws its teams at once: the teams and their people
  // (quick), then each person's Capacidade and their tasks, each as it is counted.
  app.get(
    '/teams/overview/people',
    { schema: { response: { 200: teamOverviewPeopleResponse, 401: errorResponse } } },
    async (request) => readTeamOverviewPeople(db, requireActor(request)),
  );
  app.get(
    '/teams/overview/capacity',
    { schema: { response: { 200: teamOverviewCapacityResponse, 401: errorResponse } } },
    async (request) => readTeamOverviewCapacity(db, requireActor(request), now()),
  );
  app.get(
    '/teams/overview/tasks',
    { schema: { response: { 200: teamOverviewTasksResponse, 401: errorResponse } } },
    async (request) => readTeamOverviewTasks(db, requireActor(request), now()),
  );
  // The tasks under one of a person's counts (Abertas, Entregues), asked for when it opens: the
  // tasks part sends only the counts. 404 for someone Equipes does not list for the viewer.
  for (const list of OVERVIEW_LISTS) {
    app.get(
      `/teams/overview/people/:id/${list}`,
      {
        schema: {
          params: idParams,
          response: { 200: overviewTaskListResponse, 401: errorResponse, 404: errorResponse },
        },
      },
      async (request) =>
        readTeamOverviewList(db, requireActor(request), request.params.id, list, now()),
    );
  }

  // `lists.teams` (403 without it).
  app.post(
    '/teams',
    {
      schema: {
        body: createTeamBody,
        response: {
          201: teamResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, createTeam, request.body);
      return reply.code(201).send(toResponse(result, []));
    },
  );

  // `lists.teams`. 404 for a team or a user the actor cannot see; 403 `cannot_add_self_to_team`
  // (only an Administrador joins a team themself), `team_widens_own_reach` (the actor is in the team
  // and a switch of theirs reaches only their team) or `team_opens_unadministered_work` (the actor
  // is not board admin of every board the team opens, or it opens projects and they do not manage
  // projects), or `team_widens_others_reach` (a switch at "sua equipe", of the person or of someone
  // in the team, would reach somebody the actor does not reach with it); 409 if already a member.
  app.post(
    '/teams/:id/members',
    {
      schema: {
        params: idParams,
        body: addTeamMemberBody,
        response: {
          201: addedTeamMemberResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, addTeamMember, {
        ...request.body,
        teamId: request.params.id,
      });
      return reply.code(201).send(result);
    },
  );

  // `lists.teams`. Renames, archives (`isArchived: true`) or restores a team.
  app.patch(
    '/teams/:id',
    {
      schema: {
        params: idParams,
        body: updateTeamBody,
        response: {
          200: teamResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateTeam, {
        id: request.params.id,
        changes: request.body,
      });
      return toResponse(result, await membersOfTeam(db, result.id));
    },
  );

  // `lists.teams`. Only a team with no task on its boards (409); its boards stay, closed to it.
  app.delete(
    '/teams/:id',
    {
      schema: {
        params: idParams,
        response: {
          204: z.null().describe('No content'),
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, deleteTeam, { id: request.params.id });
      reply.code(204);
    },
  );

  // `lists.teams`. 404 for a team the actor cannot see, or someone who is not in it.
  app.delete(
    '/teams/:id/members/:userId',
    {
      schema: {
        params: teamMemberParams,
        response: {
          204: z.null().describe('No content'),
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, removeTeamMember, {
        teamId: request.params.id,
        userId: request.params.userId,
      });
      reply.code(204);
    },
  );
};
