// `GET /tasks/rows`: a page of tasks as Eu's lists show them (`taskListRowResponse`): Tarefas para
// mim, Que criei, Que sigo and Ajustar horas. Owner, 2026-12-09: a list selects only what the list
// needs. The tasks table is read for a row's columns alone, never the description; comments are
// only counted (in their index); no people, tags or board rights are looked up, since no row shows
// them. The query, the filters, the orders, the paging and visibility are those of `GET /tasks`
// and `GET /tasks/cards` (task-queries.ts), so a cursor from one is a cursor for the others.
import { assertCanSee, finishedStageIds, type Db } from '@rr/db';
import {
  pageOf,
  taskListQuery,
  taskListRowResponse,
  type Actor,
  type TaskListRowResponse,
} from '@rr/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { errorResponse } from '../http/errors.js';
import { pageResponse, parsePage } from '../http/pagination.js';
import { taskRowPageQuery, taskRowSortKey, type TaskListRow } from './task-queries.js';
import { commentCountsOf } from './tasks.js';

/** The rows for these tasks, in the same order, with their comment counts and locks. */
async function taskListRowResponses(db: Db, rows: TaskListRow[]): Promise<TaskListRowResponse[]> {
  if (rows.length === 0) return [];
  const commentCounts = await commentCountsOf(
    db,
    rows.map((task) => task.id),
  );
  const finished = await finishedStageIds(db, [...new Set(rows.map((task) => task.stageId))]);
  return rows.map((task) => ({
    id: task.id,
    number: task.number,
    title: task.title,
    boardId: task.boardId,
    stageId: task.stageId,
    projectId: task.projectId,
    typeId: task.typeId,
    enteredStageAt: task.enteredStageAt.toISOString(),
    desiredDueAt: task.desiredDueAt?.toISOString() ?? null,
    isUrgent: task.isUrgent,
    isClosed: task.isClosed,
    estimateMinutes: task.estimateMinutes,
    isOngoing: task.isOngoing,
    commentCount: commentCounts.get(task.id) ?? 0,
    isLocked: finished.has(task.stageId),
  }));
}

/** One page of rows, as `GET /tasks` would page the same tasks. */
async function rowPage(db: Db, actor: Actor, query: typeof taskListQuery._output) {
  const { limit, cursor } = parsePage(query);
  const { boardId, stageId, order, direction, ...filters } = query;
  if (boardId !== undefined) await assertCanSee('board', db, actor, boardId);
  if (stageId !== undefined) await assertCanSee('stage', db, actor, stageId);
  const page = { limit, cursor, boardId, stageId, order, direction, filters };
  const rows = await taskRowPageQuery(db, actor, page);
  const { items, nextCursor } = pageResponse(rows, limit, (row) => taskRowSortKey(row, order));
  return { items: await taskListRowResponses(db, items), nextCursor };
}

export const taskRowRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad query.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // The same tasks, order, filters and pages as `GET /tasks`, as list rows. 404 for a board or
  // stage the actor cannot see.
  app.get(
    '/tasks/rows',
    {
      schema: {
        querystring: taskListQuery,
        response: {
          200: pageOf(taskListRowResponse),
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => rowPage(db, requireActor(request), request.query),
  );
};
