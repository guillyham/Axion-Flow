// `GET /tasks/:number/history`: Registro's tree view (spec §21, §22). With `chain=true`, the log
// of every task of the task's chain that the reader can see, merged into one list oldest first,
// with what the tree needs to draw it: the trunk (the main task), each follow-up's parent (whose
// delivery offers it), the follow-up still to be created, and the stages and boards the moves
// went through. A read of `events` like the log (task-log.ts); it has no storage of its own.
//
// Visibility comes only from `visibility.ts`: a chain task the reader cannot see is left out with
// all its events, as if the chain did not have it.
import {
  boards,
  boardStages,
  events,
  taskFollowups,
  tasks,
  visibleBoardIds,
  visibleStageIds,
  visibleTasks,
  type Db,
} from '@rr/db';
import {
  taskHistoryQuery,
  taskHistoryResponse,
  taskNumberParams,
  type Actor,
  type HistoryEntryResponse,
  type HistoryPendingResponse,
  type HistoryStageResponse,
  type HistoryTaskResponse,
} from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { RouteDeps } from '../app.js';
import { requireActor } from '../auth/plugin.js';
import { nextFollowupAfter } from '../commands/chain.js';
import { visibleTaskByNumber, type TaskRow } from '../commands/tasks.js';
import { errorResponse } from '../http/errors.js';
import { logEntries, logScope } from './task-log.js';

/** A chain task the reader sees, with the id of the task whose delivery offers it. */
type ChainTask = { row: TaskRow; parentId: string | null };

/** The chain as stored: its main task and its items, round by round, each round in order. */
type ChainItem = { id: string; round: number; position: number; createdTaskId: string | null };
type Chain = { mainId: string; items: ChainItem[] };

async function chainOf(db: Db, task: TaskRow): Promise<Chain> {
  const mainId = task.mainTaskId ?? task.id;
  const items = await db
    .select({
      id: taskFollowups.id,
      round: taskFollowups.round,
      position: taskFollowups.position,
      createdTaskId: taskFollowups.createdTaskId,
    })
    .from(taskFollowups)
    .where(eq(taskFollowups.taskId, mainId))
    .orderBy(asc(taskFollowups.round), asc(taskFollowups.position));
  return { mainId, items };
}

/**
 * The task whose delivery offers an item: the main task for the first item of each round, the
 * task of the item before it in the same round for the rest (null while that one is pending).
 */
function parentIdOf(chain: Chain, item: ChainItem): string | null {
  if (item.position === 0) return chain.mainId;
  const before = chain.items.find(
    (other) => other.round === item.round && other.position === item.position - 1,
  );
  return before?.createdTaskId ?? null;
}

/** The chain's tasks the reader sees: the main task first, then the follow-ups in chain order. */
async function visibleChainTasks(db: Db, actor: Actor, chain: Chain): Promise<ChainTask[]> {
  const ids = [chain.mainId, ...chain.items.flatMap((item) => item.createdTaskId ?? [])];
  const rows = await db
    .select()
    .from(tasks)
    .where(and(inArray(tasks.id, ids), visibleTasks(db, actor)));
  const rowOf = new Map(rows.map((row) => [row.id, row]));

  const found: ChainTask[] = [];
  const main = rowOf.get(chain.mainId);
  if (main) found.push({ row: main, parentId: null });
  for (const item of chain.items) {
    const row = item.createdTaskId === null ? undefined : rowOf.get(item.createdTaskId);
    if (row) found.push({ row, parentId: parentIdOf(chain, item) });
  }
  return found;
}

/**
 * The items a delivery offers now: in each round, the first item still to be created whose task
 * before it exists and is one the reader sees. The tree draws each as a stub from that task's
 * delivery; the items after it in its round wait on it.
 */
async function pendingFollowups(
  db: Db,
  chain: Chain,
  shown: ChainTask[],
): Promise<HistoryPendingResponse[]> {
  const pending: HistoryPendingResponse[] = [];
  for (const item of chain.items) {
    if (item.createdTaskId !== null) continue;
    const parent = shown.find((task) => task.row.id === parentIdOf(chain, item));
    if (!parent) continue;
    const next = await nextFollowupAfter(db, parent.row);
    if (next?.id === item.id) pending.push({ ...next, parentNumber: parent.row.number });
  }
  return pending;
}

/** Every shown task's log entries, tagged with the task, in the order they were written. */
async function mergedEntries(db: Db, actor: Actor, shown: ChainTask[]) {
  const tagged: { seq: number; entry: HistoryEntryResponse }[] = [];
  for (const { row } of shown) {
    const rows = await db
      .select()
      .from(events)
      .where(logScope(actor.companyId, row.id))
      .orderBy(asc(events.seq));
    const entries = await logEntries(db, actor, rows);
    entries.forEach((entry, index) => {
      tagged.push({ seq: rows[index]!.seq, entry: { ...entry, taskNumber: row.number } });
    });
  }
  // `seq` is the order events were written in: across tasks too, oldest first.
  tagged.sort((a, b) => a.seq - b.seq);
  return tagged.map((item) => item.entry);
}

/** The ids a move entry names under `fromKey` and `toKey`. */
function movedIds(entries: HistoryEntryResponse[], fromKey: string, toKey: string): string[] {
  const ids: string[] = [];
  for (const entry of entries) {
    if (entry.type !== 'task.moved') continue;
    for (const value of [entry.data[fromKey], entry.data[toKey]]) {
      if (typeof value === 'string') ids.push(value);
    }
  }
  return ids;
}

/** The stages the tasks are in and the moves went through; names only where the reader sees. */
async function stagesOf(
  db: Db,
  actor: Actor,
  shown: ChainTask[],
  entries: HistoryEntryResponse[],
): Promise<HistoryStageResponse[]> {
  const ids = [
    ...new Set([
      ...shown.map((task) => task.row.stageId),
      ...movedIds(entries, 'fromStageId', 'toStageId'),
    ]),
  ];
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: boardStages.id,
      name: boardStages.name,
      timeBehaviour: boardStages.timeBehaviour,
      isAborted: boardStages.isAborted,
    })
    .from(boardStages)
    .where(and(eq(boardStages.companyId, actor.companyId), inArray(boardStages.id, ids)));
  const seen = await db
    .select({ id: boardStages.id })
    .from(boardStages)
    .where(and(inArray(boardStages.id, ids), inArray(boardStages.id, visibleStageIds(db, actor))));
  const visible = new Set(seen.map((stage) => stage.id));
  return rows.map((stage) => ({ ...stage, name: visible.has(stage.id) ? stage.name : null }));
}

/** The boards the tasks are on and the moves went between, those the reader sees. */
async function boardsOf(
  db: Db,
  actor: Actor,
  shown: ChainTask[],
  entries: HistoryEntryResponse[],
): Promise<{ id: string; name: string }[]> {
  const ids = [
    ...new Set([
      ...shown.map((task) => task.row.boardId),
      ...movedIds(entries, 'fromBoardId', 'toBoardId'),
    ]),
  ];
  return db
    .select({ id: boards.id, name: boards.name })
    .from(boards)
    .where(and(inArray(boards.id, ids), inArray(boards.id, visibleBoardIds(db, actor))));
}

function historyTask(
  task: ChainTask,
  shown: ChainTask[],
  stages: HistoryStageResponse[],
): HistoryTaskResponse {
  const parent = shown.find((other) => other.row.id === task.parentId);
  const stage = stages.find((candidate) => candidate.id === task.row.stageId);
  return {
    number: task.row.number,
    title: task.row.title,
    parentNumber: parent?.row.number ?? null,
    isDone: stage?.timeBehaviour === 'done',
  };
}

export const taskHistoryRoutes: FastifyPluginAsyncZod<RouteDeps> = async (app, { db }) => {
  // Who is asking comes before what they sent: no login → 401 even with a bad query.
  app.addHook('preValidation', async (request) => {
    requireActor(request);
  });

  // Not paged: a chain has at most six tasks, and the tree draws all of their history at once.
  // 404 unless the actor can see the task (a deleted task: 404 too).
  app.get(
    '/tasks/:number/history',
    {
      schema: {
        params: taskNumberParams,
        querystring: taskHistoryQuery,
        response: {
          200: taskHistoryResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
        },
      },
    },
    async (request) => {
      const actor = requireActor(request);
      const task = await visibleTaskByNumber(db, actor, request.params.number);

      let chain: Chain = { mainId: task.id, items: [] };
      if (request.query.chain) chain = await chainOf(db, task);
      const shown = await visibleChainTasks(db, actor, chain);
      const entries = await mergedEntries(db, actor, shown);
      const stages = await stagesOf(db, actor, shown, entries);
      const main = shown.find((candidate) => candidate.row.id === chain.mainId);

      return {
        mainNumber: main?.row.number ?? null,
        tasks: shown.map((candidate) => historyTask(candidate, shown, stages)),
        pending: await pendingFollowups(db, chain, shown),
        stages,
        boards: await boardsOf(db, actor, shown, entries),
        items: entries,
      };
    },
  );
};
