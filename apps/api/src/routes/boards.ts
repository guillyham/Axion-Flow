import {
  activePeopleWhoSeeBoard,
  administeredBoardIds,
  assertCanSee,
  boardMembers,
  boards,
  boardStages,
  tasks,
  teams,
  visibleBoardIds,
  visibleStageIds,
  type Db,
} from '@rr/db';
import {
  addBoardMemberBody,
  addedBoardMemberResponse,
  AppError,
  BOARD_ACTION_PERMISSIONS,
  boardDetailResponse,
  boardListItemResponse,
  boardMemberParams,
  boardPeopleResponse,
  boardResponse,
  boardTaskCountsResponse,
  createBoardBody,
  createdBoardResponse,
  createStageBody,
  idParams,
  pageOf,
  pageQuery,
  stageResponse,
  taskFilterQuery,
  updateBoardBody,
  updateStageBody,
  type Actor,
  type BoardDetailResponse,
  type BoardListItemResponse,
  type BoardResponse,
  type StageResponse,
} from '@rr/shared';
import { and, asc, eq, exists, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { deleteBoard, removeBoardMember, updateBoard } from '../commands/board-admin.js';
import { teamIdsOfBoard, teamIdsOfBoards } from '../commands/board-teams.js';
import {
  addBoardMember,
  createBoard,
  createStage,
  removeStage,
  updateStage,
  type BoardMember,
  type BoardRow,
  type StageRow,
} from '../commands/boards.js';
import { readOrganizeOrder } from '../commands/organize-order.js';
import { executeCommand } from '../commands/bus.js';
import { actorCan } from '../commands/permissions.js';
import { errorResponse } from '../http/errors.js';
import { afterCursor, pageResponse, parsePage } from '../http/pagination.js';
import { boardTaskCountsQuery } from './task-queries.js';

/** A board as the API shows it; `teamIds` from `board_teams` (board-teams.ts). */
function toBoard(board: BoardRow, teamIds: string[]): BoardResponse {
  return {
    id: board.id,
    name: board.name,
    teamIds,
    isLocked: board.isLocked,
    isSprint: board.isSprint,
    sprintStartsOn: board.sprintStartsOn,
    sprintEndsOn: board.sprintEndsOn,
    createdAt: board.createdAt.toISOString(),
    updatedAt: board.updatedAt.toISOString(),
  };
}

function toStage(stage: StageRow): StageResponse {
  return {
    id: stage.id,
    boardId: stage.boardId,
    name: stage.name,
    position: stage.position,
    timeBehaviour: stage.timeBehaviour,
    isFixed: stage.isFixed,
    isAborted: stage.isAborted,
    isOrganizedAutomatically: stage.isOrganizedAutomatically,
    createdAt: stage.createdAt.toISOString(),
    updatedAt: stage.updatedAt.toISOString(),
  };
}

function toDetail(
  board: BoardRow,
  teamIds: string[],
  stages: StageRow[],
  members: BoardMember[],
  organizeOrder: string[],
  /** Null leaves `hasTasks` out (see `readBoard`). A new board's stages hold nothing. */
  stagesWithTasks: ReadonlySet<string> | null = new Set(),
): BoardDetailResponse {
  const withTaskHint = (stage: StageRow) =>
    stagesWithTasks === null
      ? toStage(stage)
      : { ...toStage(stage), hasTasks: stagesWithTasks.has(stage.id) };
  return {
    ...toBoard(board, teamIds),
    stages: stages.map(withTaskHint),
    members: members.map(({ userId, isAdmin }) => ({ userId, isAdmin })),
    organizeOrder,
  };
}

/**
 * A board with its stages in order and its members, oldest membership first. `hasTasks` goes only
 * to people who may edit the stages (`boards.edit_stages`), the only ones offered "Apagar coluna": it
 * counts every task, those the viewer cannot see too, so anyone else would learn of hidden work.
 */
async function readBoard(db: Db, actor: Actor, boardId: string): Promise<BoardDetailResponse> {
  const [board] = await db.select().from(boards).where(eq(boards.id, boardId));
  if (!board) throw new AppError('not_found', 404);
  const stages = await db
    .select()
    .from(boardStages)
    .where(eq(boardStages.boardId, board.id))
    .orderBy(asc(boardStages.position));
  const members = await db
    .select({ userId: boardMembers.userId, isAdmin: boardMembers.isAdmin })
    .from(boardMembers)
    .where(eq(boardMembers.boardId, board.id))
    .orderBy(boardMembers.createdAt, boardMembers.userId);
  const allowedBoardActions = await allowedActionsOn(db, actor, board.id);
  const mayEditStages = allowedBoardActions.includes('boards.edit_stages');
  const stagesWithTasks = mayEditStages ? await stagesHoldingTasks(db, board.id) : null;
  const teamIds = await teamIdsOfBoard(db, board.id);
  const organizeOrder = await readOrganizeOrder(db, board.id);
  const detail = toDetail(board, teamIds, stages, members, organizeOrder, stagesWithTasks);
  return { ...detail, allowedBoardActions };
}

/** The board switches the actor has on this board, from their profile or as its admin. */
async function allowedActionsOn(
  db: Db,
  actor: Actor,
  boardId: string,
): Promise<NonNullable<BoardDetailResponse['allowedBoardActions']>> {
  const allowed: NonNullable<BoardDetailResponse['allowedBoardActions']> = [];
  for (const permission of BOARD_ACTION_PERMISSIONS) {
    if (await actorCan(db, actor, permission, { boardId })) allowed.push(permission);
  }
  return allowed;
}

/**
 * The board's stages that still hold a task, counted the way `removeStage` counts: every task
 * row pointing at the stage, delivered ones included.
 */
async function stagesHoldingTasks(db: Db, boardId: string): Promise<Set<string>> {
  // One index probe per stage (EXISTS) instead of a DISTINCT over every task of the board.
  const rows = await db
    .select({ stageId: boardStages.id })
    .from(boardStages)
    .where(
      and(
        eq(boardStages.boardId, boardId),
        exists(db.select({ id: tasks.id }).from(tasks).where(eq(tasks.stageId, boardStages.id))),
      ),
    );
  return new Set(rows.map((row) => row.stageId));
}

/**
 * Which of these teams are locked. A board takes nothing new while it, or any of its teams, is
 * locked (`assertBoardOpen`, board-lock.ts).
 */
async function lockedTeamsOf(db: Db, teamIdsByBoard: Map<string, string[]>): Promise<Set<string>> {
  const teamIds = [...new Set([...teamIdsByBoard.values()].flat())];
  if (teamIds.length === 0) return new Set();
  const locked = await db
    .select({ id: teams.id })
    .from(teams)
    .where(and(inArray(teams.id, teamIds), eq(teams.isLocked, true)));
  return new Set(locked.map((team) => team.id));
}

/**
 * The boards of a page of `GET /boards` as Quadros' cards need them: `canAdmin` for each, and
 * `hasTasks` only where the caller administers the board (see `boardListItemResponse`).
 */
async function toListItems(
  db: Db,
  actor: Actor,
  rows: BoardRow[],
): Promise<BoardListItemResponse[]> {
  if (rows.length === 0) return [];
  const pageIds = rows.map((board) => board.id);
  const administered = await db
    .select({ id: boards.id })
    .from(boards)
    .where(and(inArray(boards.id, pageIds), inArray(boards.id, administeredBoardIds(db, actor))));
  const adminIds = new Set(administered.map((board) => board.id));
  const withTasks =
    adminIds.size === 0
      ? []
      : await db
          .select({ boardId: boards.id })
          .from(boards)
          .where(
            and(
              inArray(boards.id, [...adminIds]),
              exists(db.select({ id: tasks.id }).from(tasks).where(eq(tasks.boardId, boards.id))),
            ),
          );
  const busyIds = new Set(withTasks.map((row) => row.boardId));
  const teamIdsByBoard = await teamIdsOfBoards(db, pageIds);
  const lockedTeamIds = await lockedTeamsOf(db, teamIdsByBoard);
  return rows.map((board) => {
    const canAdmin = adminIds.has(board.id);
    const teamIds = teamIdsByBoard.get(board.id) ?? [];
    const isTeamLocked = teamIds.some((teamId) => lockedTeamIds.has(teamId));
    const acceptsNewTasks = !board.isLocked && !isTeamLocked;
    const item = { ...toBoard(board, teamIds), canAdmin, acceptsNewTasks };
    return canAdmin ? { ...item, hasTasks: busyIds.has(board.id) } : item;
  });
}

export const boardRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  app.get(
    '/stages',
    {
      schema: {
        response: {
          200: z.array(
            z.object({
              id: z.string(),
              boardId: z.string(),
              name: z.string(),
              boardName: z.string(),
            }),
          ),
          401: errorResponse,
        },
      },
    },
    async (request) => {
      return db
        .select({
          id: boardStages.id,
          boardId: boardStages.boardId,
          name: boardStages.name,
          boardName: boards.name,
        })
        .from(boardStages)
        .innerJoin(boards, eq(boards.id, boardStages.boardId))
        .where(inArray(boardStages.id, visibleStageIds(db, requireActor(request))))
        .orderBy(asc(boards.name), asc(boardStages.position));
    },
  );

  // The boards the actor can see, by name (without stages and members: `GET /boards/:id`).
  app.get(
    '/boards',
    {
      schema: {
        querystring: pageQuery,
        response: { 200: pageOf(boardListItemResponse), 400: errorResponse, 401: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { limit, cursor } = parsePage(request.query);
      const rows = await db
        .select()
        .from(boards)
        .where(
          and(
            inArray(boards.id, visibleBoardIds(db, actor)),
            afterCursor(boards.name, boards.id, cursor),
          ),
        )
        .orderBy(boards.name, boards.id)
        .limit(limit + 1);
      return pageResponse(await toListItems(db, actor, rows), limit, (board) => board.name);
    },
  );

  // `boards.create` (403 without it). The board comes with its fixed Backlog, open to `teamIds`,
  // and the user who created it as its admin. 404 for a team the actor cannot see; 422
  // `team_locked` for a locked team. With `copyAutomationsFromBoardId`, the columns and rules of
  // that board too (404 when the actor cannot see it); `automationCopy` says what was left out.
  app.post(
    '/boards',
    {
      schema: {
        body: createBoardBody,
        response: {
          201: createdBoardResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, createBoard, request.body);
      const allowedBoardActions = await allowedActionsOn(db, actor, result.board.id);
      const organizeOrder = await readOrganizeOrder(db, result.board.id);
      const { board, teamIds, stages, members } = result;
      const detail = toDetail(board, teamIds, stages, members, organizeOrder);
      const { automationCopy } = result;
      return reply.code(201).send({ ...detail, allowedBoardActions, automationCopy });
    },
  );

  // One board with its stages in order and its members. 404 unless the actor can see it.
  app.get(
    '/boards/:id',
    {
      schema: {
        params: idParams,
        response: { 200: boardDetailResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSee('board', db, actor, request.params.id);
      return readBoard(db, actor, request.params.id);
    },
  );

  // The active people who see the board: who its tasks can be assigned to, as the server checks
  // it (`assertCanBeAssigned`), each marked `assignable` when the actor's Atribuir tarefas reaches
  // them. 404 unless the actor can see the board.
  app.get(
    '/boards/:id/people',
    {
      schema: {
        params: idParams,
        response: { 200: boardPeopleResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      await assertCanSee('board', db, actor, request.params.id);
      const userIds = await activePeopleWhoSeeBoard(db, actor.companyId, request.params.id);
      const people = [];
      for (const id of userIds) {
        // Each person as the Atribuir check of the assigning doors sees them (`assertMayAssign`).
        people.push({
          id,
          assignable: await actorCan(db, actor, 'tasks.assign', { personId: id }),
        });
      }
      return { userIds, people };
    },
  );

  // How many of the board's tasks each column holds, with the board's filters applied: the column
  // headers, and the collapsed done columns, whose tasks the board does not download. One GROUP BY
  // on `tasks_board_stage_idx`. 404 unless the actor can see the board.
  app.get(
    '/boards/:id/task-counts',
    {
      schema: {
        params: idParams,
        querystring: taskFilterQuery,
        response: {
          200: boardTaskCountsResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const boardId = request.params.id;
      await assertCanSee('board', db, actor, boardId);
      return { stages: await boardTaskCountsQuery(db, actor, boardId, request.query) };
    },
  );

  // `boards.edit_settings` or a board admin: rename, lock or unlock the board, or set its sprint
  // dates (Quadros › ⋯, Configurações › Geral). 404 for a board the actor cannot see; 403 without
  // the permission; 400 for an empty name or a sprint that ends before it starts. Its teams: routes/board-teams.ts.
  app.patch(
    '/boards/:id',
    {
      schema: {
        params: idParams,
        body: updateBoardBody,
        response: {
          200: boardResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateBoard, {
        id: request.params.id,
        changes: request.body,
      });
      return toBoard(result, await teamIdsOfBoard(db, result.id));
    },
  );

  // `boards.archive`: Quadros › ⋯ › Apagar. 409 while the board holds any task.
  app.delete(
    '/boards/:id',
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
      await executeCommand(db, { actor, now: now() }, deleteBoard, { id: request.params.id });
      reply.code(204);
    },
  );

  // `boards.manage_members` or a board admin: Acesso. 404 for somebody not on the board; 409 for
  // its last admin.
  app.delete(
    '/boards/:id/members/:userId',
    {
      schema: {
        params: boardMemberParams,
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
      await executeCommand(db, { actor, now: now() }, removeBoardMember, {
        boardId: request.params.id,
        userId: request.params.userId,
      });
      reply.code(204);
    },
  );

  // `boards.manage_members` or a board admin. 404 for a board or a user the actor cannot see; 403 for somebody on the board
  // who is not its admin; 409 if the user is already on it.
  app.post(
    '/boards/:id/members',
    {
      schema: {
        params: idParams,
        body: addBoardMemberBody,
        response: {
          201: addedBoardMemberResponse,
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
      const { result } = await executeCommand(db, { actor, now: now() }, addBoardMember, {
        ...request.body,
        boardId: request.params.id,
      });
      return reply.code(201).send(result);
    },
  );

  // `boards.edit_stages` or a board admin. The stage goes after `after`, before `before`, or to the end; 422
  // `stage_fixed` for a place before the Backlog; 404 for a neighbour that is not on the board.
  app.post(
    '/boards/:id/stages',
    {
      schema: {
        params: idParams,
        body: createStageBody,
        response: {
          201: stageResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
          422: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, createStage, {
        ...request.body,
        boardId: request.params.id,
      });
      return reply.code(201).send(toStage(result));
    },
  );

  // `boards.edit_stages` or a board admin. Changes only what is sent; `after` / `before` move the stage. 422
  // `stage_fixed` for a move of the Backlog or a new type for it (a new name is fine), a move in front
  // of it, and for a change that would leave the board without an open or a done stage.
  app.patch(
    '/stages/:id',
    {
      schema: {
        params: idParams,
        body: updateStageBody,
        response: {
          200: stageResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
          422: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result } = await executeCommand(db, { actor, now: now() }, updateStage, {
        id: request.params.id,
        changes: request.body,
      });
      return toStage(result);
    },
  );

  // `boards.edit_stages` or a board admin; the Backlog too. 422 `stage_fixed` for the board's last
  // open or last done stage; 409 while the stage still has tasks.
  app.delete(
    '/stages/:id',
    {
      schema: {
        params: idParams,
        response: {
          204: z.null().describe('No content'),
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
          422: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, removeStage, {
        id: request.params.id,
      });
      reply.code(204);
    },
  );
};
