import {
  assertCanSee,
  boards,
  boardStages,
  editableTasks,
  finishedStageIds,
  tags,
  taskComments,
  taskFollowups,
  tasks,
  taskTags,
  taskTypes,
  users,
  visibleBoardIds,
  visibleTasks,
  type Db,
} from '@rr/db';
import {
  bulkTaskBody,
  bulkTaskResponse,
  can,
  canSomewhere,
  cloneTaskBody,
  createTaskBody,
  chainEnabledBody,
  chainStepsBody,
  followupPlannedAssigneeBody,
  idInput,
  idParams,
  moveTaskBody,
  pageOf,
  taskListQuery,
  taskFilterQuery,
  ruleTasksCreateResponse,
  taskMoveResponse,
  taskNumberParams,
  taskResponse,
  taskWriteResponse,
  updateTaskBody,
  type Actor,
  type PermissionHolder,
  type ChainFollowupResponse,
  type ChainTaskResponse,
  type TaskChainResponse,
  type TaskResponse,
  type TaskTagResponse,
} from '@rr/shared';
import { and, asc, count, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { createRuleTasks, ruleOffersFor } from '../commands/board-automation-offers.js';
import { applyBulkAction } from '../commands/bulk.js';
import { executeCommand } from '../commands/bus.js';
import { setChainSteps } from '../commands/chain-steps.js';
import { setChainEnabled } from '../commands/chain-switch.js';
import { cloneTask } from '../commands/clone.js';
import { setFollowupPlannedAssignee } from '../commands/followup-planned-assignee.js';
import { createFollowup } from '../commands/followups.js';
import { assignableAmong, permissionsOf } from '../commands/permissions.js';
import {
  relationIn,
  taskRelationsFor,
  type Relation,
  type TaskOwnership,
} from '../commands/reach.js';
import { deleteTask } from '../commands/task-delete.js';
import { taskVersion } from '../commands/task-version.js';
import {
  createTask,
  moveTask,
  namedAssigneesOf,
  updateTask,
  visibleTaskByNumber,
  type TaskRow,
} from '../commands/tasks.js';
import { errorResponse } from '../http/errors.js';
import { pageResponse, parsePage } from '../http/pagination.js';
import { taskCountQuery, taskPageQuery, taskPageSortKey } from './task-queries.js';

/**
 * The chain of each of these tasks, by task id (spec §22): for a main task its follow-ups, for a
 * follow-up task its main task and the main task's follow-ups. A deleted task is in no chain
 * any more (spec §28): its follow-ups stand alone, and its own step is pending again. A chain task
 * the actor cannot see (visibility.ts `visibleTasks`) is named by nothing of its own: the main
 * task is null with `isMainHidden`, a created step has no task and `isTaskHidden`.
 */
async function chainsOf(
  db: Db,
  actor: Actor,
  rows: TaskRow[],
): Promise<Map<string, TaskChainResponse>> {
  const mainOf = (task: TaskRow) => task.mainTaskId ?? task.id;
  const mainIds = [...new Set(rows.map(mainOf))];
  const items = await db
    .select({
      id: taskFollowups.id,
      taskId: taskFollowups.taskId,
      round: taskFollowups.round,
      position: taskFollowups.position,
      typeId: taskFollowups.typeId,
      typeName: taskTypes.name,
      plannedTitle: taskFollowups.plannedTitle,
      maxDurationMinutes: taskFollowups.maxDurationMinutes,
      isOngoing: taskFollowups.isOngoing,
      createdTaskId: taskFollowups.createdTaskId,
      plannedAssigneeId: users.id,
      plannedAssigneeName: users.name,
    })
    .from(taskFollowups)
    .innerJoin(taskTypes, eq(taskTypes.id, taskFollowups.typeId))
    .leftJoin(users, eq(users.id, taskFollowups.plannedAssigneeId))
    .where(inArray(taskFollowups.taskId, mainIds))
    .orderBy(asc(taskFollowups.taskId), asc(taskFollowups.round), asc(taskFollowups.position));
  const plannedIds = [...new Set(items.flatMap((item) => item.plannedAssigneeId ?? []))];
  const removable = await assignableAmong(db, actor, plannedIds);
  const summaryIds = [
    ...new Set([
      ...rows.flatMap((task) => task.mainTaskId ?? []),
      ...items.flatMap((item) => item.createdTaskId ?? []),
    ]),
  ];
  const summaries =
    summaryIds.length === 0
      ? []
      : await db
          .select({
            id: tasks.id,
            number: tasks.number,
            title: tasks.title,
            stageName: boardStages.name,
            timeBehaviour: boardStages.timeBehaviour,
          })
          .from(tasks)
          .innerJoin(boardStages, eq(boardStages.id, tasks.stageId))
          .where(and(inArray(tasks.id, summaryIds), visibleTasks(db, actor)));
  const summaryAssignees = await namedAssigneesOf(db, summaryIds);
  const summaryOf = new Map<string, ChainTaskResponse>(
    summaries.map((row) => [
      row.id,
      {
        number: row.number,
        title: row.title,
        stageName: row.stageName,
        isDone: row.timeBehaviour === 'done',
        assignees: summaryAssignees.get(row.id) ?? [],
      },
    ]),
  );
  const followupsOf = new Map<string, ChainFollowupResponse[]>();
  for (const item of items) {
    followupsOf.set(item.taskId, [
      ...(followupsOf.get(item.taskId) ?? []),
      {
        id: item.id,
        round: item.round,
        position: item.position,
        typeId: item.typeId,
        typeName: item.typeName,
        ...(item.plannedTitle === null ? {} : { plannedTitle: item.plannedTitle }),
        maxDurationMinutes: item.maxDurationMinutes,
        ...(item.plannedAssigneeId === null
          ? {}
          : {
              plannedAssignee: {
                id: item.plannedAssigneeId,
                name: item.plannedAssigneeName ?? '',
                canUnassign: removable.has(item.plannedAssigneeId),
              },
            }),
        isOngoing: item.isOngoing,
        task: item.createdTaskId === null ? null : (summaryOf.get(item.createdTaskId) ?? null),
        // Created (a deleted task leaves the step pending), but out of the actor's sight.
        ...(item.createdTaskId !== null && !summaryOf.has(item.createdTaskId)
          ? { isTaskHidden: true }
          : {}),
      },
    ]);
  }
  // The switch is the main task's (chain-switch.ts); a follow-up's chain follows it.
  const switches = await db
    .select({ id: tasks.id, isChainEnabled: tasks.isChainEnabled })
    .from(tasks)
    .where(inArray(tasks.id, mainIds));
  const isEnabledOf = new Map(switches.map((row) => [row.id, row.isChainEnabled]));
  return new Map(
    rows.map((task) => {
      const main = task.mainTaskId === null ? null : (summaryOf.get(task.mainTaskId) ?? null);
      const isMainHidden = task.mainTaskId !== null && main === null;
      const chain: TaskChainResponse = {
        main,
        followups: followupsOf.get(mainOf(task)) ?? [],
        isEnabled: isEnabledOf.get(mainOf(task)) ?? true,
      };
      return [task.id, isMainHidden ? { ...chain, isMainHidden } : chain];
    }),
  );
}

/**
 * The numbers of the tasks these were created from that the actor may be told, by task id: the
 * number of a task it sees, or of one deleted since (the number is all that is left of it, spec
 * §28); never the number of a task out of its sight.
 */
async function createdFromNumbersOf(
  db: Db,
  actor: Actor,
  rows: TaskRow[],
): Promise<Map<string, number | null>> {
  const sourceIds = [...new Set(rows.flatMap((task) => task.createdFromTaskId ?? []))];
  const visibleSources =
    sourceIds.length === 0
      ? []
      : await db
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(inArray(tasks.id, sourceIds), visibleTasks(db, actor)));
  const seen = new Set(visibleSources.map((source) => source.id));
  return new Map(
    rows.map((task) => {
      const isHidden = task.createdFromTaskId !== null && !seen.has(task.createdFromTaskId);
      return [task.id, isHidden ? null : task.createdFromTaskNumber];
    }),
  );
}

/** The tags of each of these tasks, by task id, by name. Archived ones too: the task keeps them. */
export async function tagsOf(db: Db, taskIds: string[]): Promise<Map<string, TaskTagResponse[]>> {
  const links = await db
    .select({
      taskId: taskTags.taskId,
      id: tags.id,
      name: tags.name,
      color: tags.color,
      isArchived: tags.isArchived,
    })
    .from(taskTags)
    .innerJoin(tags, eq(tags.id, taskTags.tagId))
    .where(inArray(taskTags.taskId, taskIds))
    .orderBy(asc(tags.name), asc(tags.id));
  const byTask = new Map<string, TaskTagResponse[]>();
  for (const { taskId, ...tag } of links) {
    byTask.set(taskId, [...(byTask.get(taskId) ?? []), tag]);
  }
  return byTask;
}

/** How many comments each of these tasks has, by task id. */
export async function commentCountsOf(db: Db, ids: string[]): Promise<Map<string, number>> {
  const counted = await db
    .select({ taskId: taskComments.taskId, comments: count() })
    .from(taskComments)
    .where(inArray(taskComments.taskId, ids))
    .groupBy(taskComments.taskId);
  return new Map(counted.map((row) => [row.taskId, row.comments]));
}

/**
 * The responses for these tasks, in the same order, with their assignees (and which of them the
 * actor may take off) and the number of the task each was created from (`created_from_task_number`, which stays when that task is deleted),
 * their chains, their comment counts and their tags.
 */
export async function taskResponses(
  db: Db,
  actor: Actor,
  rows: TaskRow[],
): Promise<TaskResponse[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((task) => task.id);
  const byTask = await namedAssigneesOf(db, ids);
  const assignedIds = [...new Set([...byTask.values()].flat().map((person) => person.id))];
  const removable = await assignableAmong(db, actor, assignedIds);
  const chains = await chainsOf(db, actor, rows);
  const createdFromNumbers = await createdFromNumbersOf(db, actor, rows);
  const tagsByTask = await tagsOf(db, ids);
  const commentCounts = await commentCountsOf(db, ids);
  const boardsById = await boardsOf(db, actor, rows);
  const stageNames = await stageNamesOf(db, rows);
  const { editable, deletable } = await taskRightsOf(
    db,
    actor,
    rows,
    (boardId) => boardsById.get(boardId)?.canOpen === true,
  );
  const finished = await finishedStageIds(db, [...new Set(rows.map((task) => task.stageId))]);
  return rows.map((task) => {
    const from = createdFromNumbers.get(task.id) ?? null;
    return {
      ...toResponse(task),
      version: taskVersion(
        task,
        (byTask.get(task.id) ?? []).map((person) => person.id),
      ),
      assignees: (byTask.get(task.id) ?? []).map((person) => ({
        ...person,
        canUnassign: removable.has(person.id),
      })),
      createdFrom: from === null ? null : { number: from },
      chain: chains.get(task.id)!,
      tags: tagsByTask.get(task.id) ?? [],
      commentCount: commentCounts.get(task.id) ?? 0,
      boardName: boardsById.get(task.boardId)!.name,
      canOpenBoard: boardsById.get(task.boardId)!.canOpen,
      stageName: stageNames.get(task.stageId) ?? '',
      canEdit: editable.has(task.id),
      canDelete: deletable.has(task.id),
      isLocked: finished.has(task.stageId),
    };
  });
}

/** The names of these tasks' stages, by stage id. */
async function stageNamesOf(db: Db, rows: TaskRow[]): Promise<Map<string, string>> {
  const stageIds = [...new Set(rows.map((task) => task.stageId))];
  const named = await db
    .select({ id: boardStages.id, name: boardStages.name })
    .from(boardStages)
    .where(inArray(boardStages.id, stageIds));
  return new Map(named.map((stage) => [stage.id, stage.name]));
}

/** The switches whose reach the task responses answer for: `canEdit` and `canDelete`. */
const TASK_REACHES = ['tasks.edit', 'tasks.delete'] as const;

/** What saying whether a task may be edited and deleted needs of it. */
type TaskInItsBoard = TaskOwnership & { boardId: string };

/**
 * The ids of these tasks the actor may edit and may delete, for `canEdit` and `canDelete` on a
 * task and on a card. A fixed number of queries for the whole list, never one per task: the
 * profile, where the actor may edit and, only when a reach is narrower than "todas", whose each
 * task is. `canOpenBoard`: whether the actor sees the task's board, which the caller has read.
 */
export async function taskRightsOf(
  db: Db,
  actor: Actor,
  rows: readonly TaskInItsBoard[],
  canOpenBoard: (boardId: string) => boolean,
): Promise<{ editable: Set<string>; deletable: Set<string> }> {
  const holder = await permissionsOf(db, actor);
  const relations = await taskRelationsFor(db, actor, holder, TASK_REACHES, rows);
  return {
    editable: await editableOf(db, actor, rows, holder, relations),
    deletable: deletableOf(rows, holder, relations, canOpenBoard),
  };
}

/**
 * The ids of these tasks the actor may edit, as `assertCanWriteTask` would answer: where it may
 * edit (visibility.ts `editableTasks`: the task's board, or "pode editar"), and with Editar
 * tarefas reaching the task.
 */
async function editableOf(
  db: Db,
  actor: Actor,
  rows: readonly TaskInItsBoard[],
  holder: PermissionHolder,
  relations: Map<string, Relation>,
): Promise<Set<string>> {
  // Off: they may edit none, so there is nothing to look up.
  if (!canSomewhere(holder, 'tasks.edit')) return new Set();
  const where = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        inArray(
          tasks.id,
          rows.map((task) => task.id),
        ),
        editableTasks(db, actor),
      ),
    );
  const editableIds = new Set(where.map((task) => task.id));
  return new Set(
    rows
      .filter((task) => editableIds.has(task.id))
      .filter((task) => can(holder, 'tasks.edit', { relation: relationIn(relations, task.id) }))
      .map((task) => task.id),
  );
}

/**
 * The ids of these tasks the actor may delete, as the `tasks.delete` command would answer: it sees
 * the task's board (not only the task, as a follower), and Excluir tarefas reaches the task.
 */
function deletableOf(
  rows: readonly TaskInItsBoard[],
  holder: PermissionHolder,
  relations: Map<string, Relation>,
  canOpenBoard: (boardId: string) => boolean,
): Set<string> {
  return new Set(
    rows
      .filter((task) => canOpenBoard(task.boardId))
      .filter((task) => can(holder, 'tasks.delete', { relation: relationIn(relations, task.id) }))
      .map((task) => task.id),
  );
}

/**
 * The boards of these tasks: their names, and whether the actor may open each. Someone who sees a
 * task only because they follow it sees its board's name, as the task's context, and no link.
 */
async function boardsOf(db: Db, actor: Actor, rows: TaskRow[]) {
  const boardIds = [...new Set(rows.map((task) => task.boardId))];
  const named = await db
    .select({ id: boards.id, name: boards.name })
    .from(boards)
    .where(inArray(boards.id, boardIds));
  const openable = await db
    .select({ id: boards.id })
    .from(boards)
    .where(and(inArray(boards.id, boardIds), inArray(boards.id, visibleBoardIds(db, actor))));
  const canOpen = new Set(openable.map((board) => board.id));
  return new Map(
    named.map((board) => [board.id, { name: board.name, canOpen: canOpen.has(board.id) }]),
  );
}

/** One task's response (see `taskResponses`). */
export async function taskResponseOf(db: Db, actor: Actor, task: TaskRow): Promise<TaskResponse> {
  const [response] = await taskResponses(db, actor, [task]);
  return response!;
}

function toResponse(
  task: TaskRow,
): Omit<
  TaskResponse,
  | 'assignees'
  | 'createdFrom'
  | 'chain'
  | 'tags'
  | 'commentCount'
  | 'boardName'
  | 'canOpenBoard'
  | 'stageName'
  | 'canEdit'
  | 'canDelete'
  | 'isLocked'
> {
  return {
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
    description: task.description,
    estimateMinutes: task.estimateMinutes,
    isOngoing: task.isOngoing,
  };
}

const writeErrors = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  409: errorResponse,
  422: errorResponse,
};

export const taskRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db, now, guards }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad body.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  app.get(
    '/tasks/count',
    {
      schema: {
        querystring: taskFilterQuery,
        response: {
          200: z.object({ count: z.number().int() }),
          400: errorResponse,
          401: errorResponse,
        },
      },
    },
    async (request) => {
      const [result] = await taskCountQuery(db, requireActor(request), request.query);
      return result ?? { count: 0 };
    },
  );

  // The tasks the actor can see, optionally of one board or one stage and narrowed by the board's
  // filters (task-filters.ts). Ordered by position (the order within each stage), or the newest
  // in their stage first: a done column, a page at a time; `direction` turns an order around. 404 for a board or stage the actor
  // cannot see.
  app.get(
    '/tasks',
    {
      schema: {
        querystring: taskListQuery,
        response: {
          200: pageOf(taskResponse),
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { limit, cursor } = parsePage(request.query);
      const { boardId, stageId, order, direction, ...filters } = request.query;
      if (boardId !== undefined) await assertCanSee('board', db, actor, boardId);
      if (stageId !== undefined) await assertCanSee('stage', db, actor, stageId);
      const page = { limit, cursor, boardId, stageId, order, direction, filters };
      const rows = await taskPageQuery(db, actor, page);
      const sortKey = (task: TaskResponse) => taskPageSortKey(task, order);
      return pageResponse(await taskResponses(db, actor, rows), limit, sortKey);
    },
  );

  // Everyone who sees the board, except guests (403). The task goes to the end of the stage, or
  // of the board's first column (its Backlog, while it has one). `number` is for the Administrador profile only. 422 `blocked` when a board rule refuses it;
  // the warnings of the rules it passed come back in `flags`.
  app.post(
    '/tasks',
    { schema: { body: createTaskBody, response: { 201: taskWriteResponse, ...writeErrors } } },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result, flags } = await executeCommand(
        db,
        { actor, now: now() },
        createTask,
        request.body,
        guards,
      );
      return reply.code(201).send({ ...(await taskResponseOf(db, actor, result)), flags });
    },
  );

  // One task by its number. 404 unless the actor can see it.
  app.get(
    '/tasks/:number',
    {
      schema: {
        params: taskNumberParams,
        response: { 200: taskResponse, 400: errorResponse, 401: errorResponse, 404: errorResponse },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      return taskResponseOf(db, actor, await visibleTaskByNumber(db, actor, request.params.number));
    },
  );

  // Everyone who sees the task, except guests. Changes only the fields sent; `null` clears one.
  app.patch(
    '/tasks/:number',
    {
      schema: {
        params: taskNumberParams,
        body: updateTaskBody,
        response: { 200: taskWriteResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result, flags } = await executeCommand(
        db,
        { actor, now: now() },
        updateTask,
        { number: request.params.number, changes: request.body },
        guards,
      );
      return { ...(await taskResponseOf(db, actor, result)), flags };
    },
  );

  // Everyone who sees the task, except guests (403). Deleted for good with what belongs to it
  // (spec §28): from then on 404 everywhere; the history stays and the number is not reused.
  app.delete(
    '/tasks/:number',
    {
      schema: {
        params: taskNumberParams,
        response: {
          204: z.null().describe('No content'),
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, deleteTask, {
        number: request.params.number,
      });
      reply.code(204);
    },
  );

  // Everyone who sees the task, except guests. To any stage of the task's board, after the task
  // `after`, before the task `before`, or to the end. 422 `blocked` when a board rule refuses.
  // `nextFollowup`: when this delivered the task, the chain's next follow-up still to be created
  // (the client asks "Criar a próxima tarefa?"); nothing is created here.
  app.post(
    '/tasks/:number/move',
    {
      schema: {
        params: taskNumberParams,
        body: moveTaskBody,
        response: { 200: taskMoveResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { result, flags } = await executeCommand(
        db,
        { actor, now: now() },
        moveTask,
        { ...request.body, number: request.params.number },
        guards,
      );
      return {
        ...(await taskResponseOf(db, actor, result.task)),
        flags,
        nextFollowup: result.nextFollowup,
        ruleOffers: result.hasEnteredStage ? await ruleOffersFor(db, result.task, now()) : [],
      };
    },
  );

  // Criar for a "Criar em outro quadro" rule that waits on this task (owner, 2026-12-10): the
  // person who moved the task into the rule's column, or anyone who may write the task, says Criar
  // and the rule runs as its saver. 409 when nothing waits (it ran, the task left the column).
  app.post(
    '/tasks/:number/rule-tasks/:automationId',
    {
      schema: {
        params: taskNumberParams.extend({ automationId: idInput }),
        response: { 200: ruleTasksCreateResponse, ...writeErrors },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      return createRuleTasks(
        db,
        { actor, now: now(), guards },
        { number: request.params.number, automationId: request.params.automationId },
      );
    },
  );

  // The selection bar's bulk actions (spec §27). Everyone who may write tasks (guests → 403);
  // each task is changed or refused on its own, with the reason, and a task the actor cannot see
  // is refused `not_found` like a number no task has. A move's target board or stage, or the
  // project or type to set, that the actor cannot see → 404 before anything changes.
  // `nextFollowups`: the follow-ups to offer for the tasks this delivered; none is created.
  app.post(
    '/tasks/bulk',
    {
      schema: {
        body: bulkTaskBody,
        response: {
          200: bulkTaskResponse,
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const { numbers, action } = request.body;
      return applyBulkAction(db, { actor, now: now() }, numbers, action, guards);
    },
  );

  // "Clonar" (spec §26): a new task made from this one, at the end of the stage chosen, with the
  // parts `copy` names. Everyone who sees the task and the target board, except guests (403).
  // 422 `blocked` when a board rule refuses the new task.
  app.post(
    '/tasks/:number/clone',
    {
      schema: {
        params: taskNumberParams,
        body: cloneTaskBody,
        response: { 201: taskWriteResponse, ...writeErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result, flags } = await executeCommand(
        db,
        { actor, now: now() },
        cloneTask,
        { ...request.body, number: request.params.number },
        guards,
      );
      return reply.code(201).send({ ...(await taskResponseOf(db, actor, result)), flags });
    },
  );

  // The main task's steps still to be created, in order (Tarefas encadeadas: removed, added, moved
  // or made Contínua on this task only). For whoever may edit the task.
  app.put(
    '/tasks/:number/chain-steps',
    {
      schema: {
        params: taskNumberParams,
        body: chainStepsBody,
        response: { 204: z.null().describe('No content'), ...writeErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, setChainSteps, {
        number: request.params.number,
        steps: request.body.steps,
      });
      reply.code(204);
    },
  );

  // Tarefas encadeadas on or off on the main task: off, its delivery neither offers nor creates the
  // chain's tasks. For whoever may edit the task.
  app.put(
    '/tasks/:number/chain-enabled',
    {
      schema: {
        params: taskNumberParams,
        body: chainEnabledBody,
        response: { 204: z.null().describe('No content'), ...writeErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, setChainEnabled, {
        number: request.params.number,
        isEnabled: request.body.isEnabled,
      });
      reply.code(204);
    },
  );

  // Who a chain item's task goes to when it is created (Tarefas encadeadas' person picker); null
  // leaves it to nobody. For whoever may edit the main task.
  app.put(
    '/followups/:id/planned-assignee',
    {
      schema: {
        params: idParams,
        body: followupPlannedAssigneeBody,
        response: { 204: z.null().describe('No content'), ...writeErrors },
      },
    },
    async (request, reply) => {
      const actor = requireActor(request);
      await executeCommand(db, { actor, now: now() }, setFollowupPlannedAssignee, {
        id: request.params.id,
        userId: request.body.userId,
      });
      reply.code(204);
    },
  );

  // Creates the task of a chain item ("Criar" in the delivery prompt or the chain panel). For
  // everyone who sees the chain, except guests (403). 409 `already_created` when it exists
  // already; 409 `conflict` while the item before it is still to be created.
  app.post(
    '/followups/:id/create',
    { schema: { params: idParams, response: { 201: taskWriteResponse, ...writeErrors } } },
    async (request, reply) => {
      const actor = requireActor(request);
      const { result, flags } = await executeCommand(
        db,
        { actor, now: now() },
        createFollowup,
        { id: request.params.id },
        guards,
      );
      return reply.code(201).send({ ...(await taskResponseOf(db, actor, result)), flags });
    },
  );
};
