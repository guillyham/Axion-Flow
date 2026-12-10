// `GET /tasks/cards`: a page of tasks as the board's cards show them (`taskCardResponse`). The
// board asks for one page per column when it opens, so on a big sprint that is 15 requests at
// once; `GET /tasks` answered each with the whole task (description, chain, created-from, editing
// rights), which cost a dozen queries and tens of kilobytes per page for things no card shows
// (owner request 2026-12-09; numbers in docs/reports/2026-12-09-board-load.md). The query, the
// filters, the orders, the paging and visibility are the same as `GET /tasks` (task-queries.ts).
import { assertCanSee, boards, finishedStageIds, visibleBoardIds, type Db } from '@rr/db';
import {
  pageOf,
  taskCardResponse,
  taskListQuery,
  type Actor,
  type TaskCardResponse,
} from '@rr/shared';
import { and, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { namedAssigneesOf } from '../commands/tasks.js';
import { errorResponse } from '../http/errors.js';
import { pageResponse, parsePage } from '../http/pagination.js';
import { taskCardPageQuery, taskPageSortKey, type TaskCardRow } from './task-queries.js';
import { commentCountsOf, tagsOf, taskRightsOf } from './tasks.js';

/**
 * The boards among these the actor may open. Someone who sees a task only because they follow it
 * gets its card without a way into its board (the ⋯ menu leaves out Abrir em janela).
 */
async function openableBoardIds(db: Db, actor: Actor, rows: TaskCardRow[]): Promise<Set<string>> {
  const boardIds = [...new Set(rows.map((task) => task.boardId))];
  const openable = await db
    .select({ id: boards.id })
    .from(boards)
    .where(and(inArray(boards.id, boardIds), inArray(boards.id, visibleBoardIds(db, actor))));
  return new Set(openable.map((board) => board.id));
}

/**
 * The cards for these tasks, in the same order: their people, tags, comment counts and what the
 * actor may do to each (the ⋯ menu and the card's own buttons).
 */
export async function taskCardResponses(
  db: Db,
  actor: Actor,
  rows: TaskCardRow[],
): Promise<TaskCardResponse[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((task) => task.id);
  const assigneesByTask = await namedAssigneesOf(db, ids);
  const tagsByTask = await tagsOf(db, ids);
  const commentCounts = await commentCountsOf(db, ids);
  const finished = await finishedStageIds(db, [...new Set(rows.map((task) => task.stageId))]);
  const openable = await openableBoardIds(db, actor, rows);
  const rights = await taskRightsOf(db, actor, rows, (boardId) => openable.has(boardId));
  return rows.map((task) => ({
    id: task.id,
    number: task.number,
    title: task.title,
    boardId: task.boardId,
    stageId: task.stageId,
    position: task.position,
    enteredStageAt: task.enteredStageAt.toISOString(),
    projectId: task.projectId,
    typeId: task.typeId,
    desiredStartAt: task.desiredStartAt?.toISOString() ?? null,
    desiredDueAt: task.desiredDueAt?.toISOString() ?? null,
    isUrgent: task.isUrgent,
    isClosed: task.isClosed,
    createdBy: task.createdBy,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    estimateMinutes: task.estimateMinutes,
    isOngoing: task.isOngoing,
    assignees: assigneesByTask.get(task.id) ?? [],
    tags: tagsByTask.get(task.id) ?? [],
    commentCount: commentCounts.get(task.id) ?? 0,
    canOpenBoard: openable.has(task.boardId),
    canEdit: rights.editable.has(task.id),
    canDelete: rights.deletable.has(task.id),
    isLocked: finished.has(task.stageId),
  }));
}

/** One page of cards, as `GET /tasks` would page the same tasks. */
async function cardPage(db: Db, actor: Actor, query: typeof taskListQuery._output) {
  const { limit, cursor } = parsePage(query);
  const { boardId, stageId, order, direction, ...filters } = query;
  if (boardId !== undefined) await assertCanSee('board', db, actor, boardId);
  if (stageId !== undefined) await assertCanSee('stage', db, actor, stageId);
  const page = { limit, cursor, boardId, stageId, order, direction, filters };
  const rows = await taskCardPageQuery(db, actor, page);
  const cards = await taskCardResponses(db, actor, rows);
  return pageResponse(cards, limit, (card) => taskPageSortKey(card, order));
}

export const taskCardRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad query.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // The same tasks, order, filters and pages as `GET /tasks`, as cards. 404 for a board or stage
  // the actor cannot see.
  app.get(
    '/tasks/cards',
    {
      schema: {
        querystring: taskListQuery,
        response: {
          200: pageOf(taskCardResponse),
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => cardPage(db, requireActor(request), request.query),
  );
};
