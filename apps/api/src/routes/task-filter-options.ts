// Distinct filter values across the full visible scope, without downloading or paging task rows.
// Each facet ignores its own selection so multi-selects can add another value. The values come
// from one look at the matching tasks per set of conditions (task-filter-values.ts); the names
// from the small catalogue tables, for those values alone.
import {
  boards,
  boardStages,
  boardTeams,
  clients,
  projects,
  tags,
  tasks,
  taskTypes,
  teams,
  users,
  seesEveryTask,
  visibleTasksForScans,
  visibleBoardIds,
  canSeeClientsAndProjects,
  type Db,
} from '@rr/db';
import {
  taskFilterOptionsQuery,
  taskFilterOptionsResponse,
  type Actor,
  type TaskFilters,
} from '@rr/shared';
import { and, asc, eq, exists, inArray, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { taskTableScopeConditions } from '../company-lists/task-table.js';
import { errorResponse } from '../http/errors.js';
import { taskFilterConditions } from './task-queries.js';
import { facetValues, type FacetName, type FacetRequest } from './task-filter-values.js';

type Request = z.output<typeof taskFilterOptionsQuery>;

/**
 * What each facet reads: the filter field it ignores, and for the facets that keep their selected
 * values named, the task column those values are in.
 */
const FACETS: Record<FacetName, { field: keyof TaskFilters; keepsSelected?: AnyPgColumn }> = {
  boardIds: { field: 'boardIds', keepsSelected: tasks.boardId },
  creatorIds: { field: 'creatorIds', keepsSelected: tasks.createdBy },
  projectIds: { field: 'projectIds', keepsSelected: tasks.projectId },
  typeIds: { field: 'typeIds', keepsSelected: tasks.typeId },
  assigneeIds: { field: 'assigneeIds' },
  followerIds: { field: 'followerIds' },
  tagIds: { field: 'tagIds' },
  stageIds: { field: 'stageIds' },
  urgent: { field: 'urgent' },
  // The clients are those of the projects of the tasks this facet matches.
  clientProjectIds: { field: 'clientIds' },
};

/** Whether a board takes no new tasks: locked itself, or open to a locked team. */
function isBoardLocked(db: Db) {
  const lockedTeam = db
    .select({ id: teams.id })
    .from(boardTeams)
    .innerJoin(teams, eq(teams.id, boardTeams.teamId))
    .where(and(eq(boardTeams.boardId, boards.id), eq(teams.isLocked, true)));
  return sql<boolean>`(${or(eq(boards.isLocked, true), exists(lockedTeam))})`;
}

/** The ids selected in a filter field, if it holds any. */
function selectedIds(filters: TaskFilters, field: keyof TaskFilters): string[] {
  const selected = filters[field];
  if (!Array.isArray(selected)) return [];
  return selected.filter((value): value is string => typeof value === 'string');
}

/**
 * The condition each facet's values come from: the scope and every filter but the facet's own.
 * The facets whose own field is not filtered get one shared condition object, so they share one
 * look at the tasks. A condition that only says "the tasks the actor sees", for an actor who sees
 * every task of the company, says so (`isEveryTask`): its values are read another way.
 */
function facetRequests(
  db: Db,
  actor: Actor,
  request: Request,
  facets: FacetName[],
): FacetRequest[] {
  const { scope, filters } = request;
  const narrowing = [
    ...taskFilterConditions(db, scope, undefined),
    ...taskTableScopeConditions({
      subtasks: request.subtasks,
      search: request.tableSearch,
    }),
    ...taskFilterConditions(
      db,
      request.tableFilter === 'all'
        ? {}
        : { stageKind: request.tableFilter === 'open' ? 'open' : 'done' },
      undefined,
    ),
  ].filter((condition) => condition !== undefined);
  // The matching tasks are read whole from `tasks_company_table_idx`, so visibility is checked in
  // the form for many tasks one by one (docs/reports/2026-12-10-tasks-list-load.md).
  const base = [visibleTasksForScans(db, actor), ...narrowing];
  const isEveryTask = (filterConditions: unknown[]) =>
    seesEveryTask(actor) && narrowing.length === 0 && filterConditions.length === 0;
  const everyFilterConditions = taskFilterConditions(db, filters, undefined);
  const everyFilter = and(...base, ...everyFilterConditions);
  const matching = (field: keyof TaskFilters) => {
    if (filters[field] === undefined) {
      return { condition: everyFilter, isEveryTask: isEveryTask(everyFilterConditions) };
    }
    const rest = { ...filters };
    delete rest[field];
    const restConditions = taskFilterConditions(db, rest, undefined);
    return { condition: and(...base, ...restConditions), isEveryTask: isEveryTask(restConditions) };
  };
  return facets.map((facet) => {
    const { field, keepsSelected } = FACETS[facet];
    const selected = selectedIds(filters, field);
    const own = matching(field);
    if (keepsSelected === undefined || selected.length === 0) return { facet, ...own };
    // Selected values stay named even if another filter currently excludes them. The base scope
    // still applies, so arbitrary IDs cannot reveal unrelated/private catalogue entries.
    const selectedInScope = and(...base, inArray(keepsSelected, selected));
    return { facet, condition: or(own.condition, selectedInScope), isEveryTask: own.isEveryTask };
  });
}

/** The rows of a catalogue table with these ids, by name. */
async function namedChoices(
  db: Db,
  table: typeof users | typeof projects | typeof taskTypes | typeof tags,
  ids: string[],
) {
  if (ids.length === 0) return [];
  return db
    .select({ id: table.id, name: table.name })
    .from(table)
    .where(inArray(table.id, ids))
    .orderBy(asc(table.name));
}

/** The boards among `ids` the actor sees, by name, saying which are locked. */
async function boardChoices(db: Db, actor: Actor, ids: string[]) {
  if (ids.length === 0) return [];
  return db
    .select({ id: boards.id, name: boards.name, isLocked: isBoardLocked(db) })
    .from(boards)
    .where(and(inArray(boards.id, visibleBoardIds(db, actor)), inArray(boards.id, ids)))
    .orderBy(asc(boards.name));
}

/** The clients of these projects, by name. */
async function clientChoices(db: Db, projectIds: string[]) {
  if (projectIds.length === 0) return [];
  return db
    .selectDistinct({ id: clients.id, name: clients.name })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(inArray(projects.id, projectIds))
    .orderBy(asc(clients.name));
}

/**
 * The columns among `ids` on the boards the actor sees, board by board in column order. Named
 * with their board when the scope is not one board.
 */
async function stageChoices(db: Db, actor: Actor, ids: string[], isOneBoard: boolean) {
  if (ids.length === 0) return [];
  return db
    .select({
      id: boardStages.id,
      name: isOneBoard
        ? boardStages.name
        : sql<string>`concat(${boards.name}, ' · ', ${boardStages.name})`,
    })
    .from(boardStages)
    .innerJoin(boards, eq(boards.id, boardStages.boardId))
    .where(
      and(inArray(boardStages.boardId, visibleBoardIds(db, actor)), inArray(boardStages.id, ids)),
    )
    .orderBy(asc(boards.name), asc(boardStages.position));
}

async function optionsFor(db: Db, actor: Actor, request: Request) {
  const maySeeProjects = await canSeeClientsAndProjects(db, actor);
  const facets: FacetName[] = [
    'boardIds',
    'assigneeIds',
    'creatorIds',
    'followerIds',
    'typeIds',
    'tagIds',
    'stageIds',
    'urgent',
  ];
  if (maySeeProjects) facets.push('projectIds', 'clientProjectIds');
  const values = await facetValues(db, actor.companyId, facetRequests(db, actor, request, facets));
  const isOneBoard = request.scope.boardIds?.length === 1;
  const [
    boardIds,
    assigneeIds,
    creatorIds,
    followerIds,
    projectIds,
    clientIds,
    typeIds,
    tagIds,
    stageIds,
  ] = await Promise.all([
    boardChoices(db, actor, values.boardIds),
    namedChoices(db, users, values.assigneeIds),
    namedChoices(db, users, values.creatorIds),
    namedChoices(db, users, values.followerIds),
    maySeeProjects ? namedChoices(db, projects, values.projectIds) : [],
    maySeeProjects ? clientChoices(db, values.clientProjectIds) : [],
    namedChoices(db, taskTypes, values.typeIds),
    namedChoices(db, tags, values.tagIds),
    stageChoices(db, actor, values.stageIds, isOneBoard),
  ]);
  return {
    boardIds,
    assigneeIds,
    creatorIds,
    followerIds,
    projectIds,
    clientIds,
    typeIds,
    tagIds,
    stageIds,
    urgentValues: values.urgent.sort().map((value) => ({ id: value, name: value })),
  };
}

export const taskFilterOptionsRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db }) => {
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });
  app.get(
    '/tasks/filter-options',
    {
      schema: {
        querystring: taskFilterOptionsQuery,
        response: { 200: taskFilterOptionsResponse, 400: errorResponse, 401: errorResponse },
      },
    },
    async (request) => optionsFor(db, requireActor(request), request.query),
  );
};
