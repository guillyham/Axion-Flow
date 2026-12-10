// Reads, from the permanent `events` history, the life on one board of every task that was ever
// on it: when it arrived and in which column, each move, each estimate, and when it left (moved to
// another board, or deleted). history-from-events.ts turns each task's events into dated changes
// (imported tasks from Runrun.it's real dates on their row); the sprint charts replay them
// (daily-series.ts, cycle-times.ts). Only the events that change what the charts draw are read,
// without descriptions (docs/reports/2026-12-10-sprint-screens-load.md).
import {
  boardIdsOfTaskPlacement,
  events,
  isTaskChartEvent,
  isTaskPlacementEvent,
  tasks,
  timeEntries,
  type Db,
} from '@rr/db';
import { and, eq, inArray, min, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { changesFromEvents, isImportCreation, type HistoryEvent } from './history-from-events.js';
import type { TaskHistory } from './task-changes.js';

/**
 * The task event types the charts read whole. Any of them that is not an import also marks, for
 * an imported task, where the history made here begins (history-from-events.ts).
 */
const MADE_HERE_TYPES = ['task.created', 'task.moved', 'task.updated', 'task.deleted'];

/**
 * An event's payload without the task's description: the charts never read it, and a task's
 * creation, import and every description save carry it whole.
 */
const payloadWithoutDescription = sql<unknown>`${events.payload} #- '{after,description}' #- '{before,description}'`;

type TaskRow = {
  id: string;
  number: number;
  title: string;
  stageId: string;
  enteredStageAt: Date;
  createdAt: Date;
  desiredStartAt: Date | null;
  desiredDueAt: Date | null;
  runrunitStartedAt: Date | null;
  runrunitClosedAt: Date | null;
};

type EventRow = HistoryEvent & { entityId: string; seq: number };

/** What a deleted task's events say about its title and number. */
type NamingPayload = {
  after?: { title?: string; number?: number };
  number?: number;
  snapshot?: { title?: string };
};

export type BoardTasks = {
  histories: TaskHistory[];
  /** The desired dates of the tasks on the board now, for the sprint's period. */
  desiredStartDates: Date[];
  desiredDueDates: Date[];
};

/**
 * The ids of the tasks that were ever on the board: on it now, or named by an event that put them
 * on it or took them off it (created or imported there, moved in or out, deleted from it).
 * `isTaskPlacementEvent` and `boardIdsOfTaskPlacement` let PostgreSQL find those events through
 * `events_task_board_idx`; the exact rule below then keeps only the ones that name the board in
 * the field their type uses.
 */
async function taskIdsEverOnBoard(db: Db, companyId: string, boardId: string, current: string[]) {
  const rows = await db
    .selectDistinct({ id: events.entityId })
    .from(events)
    .where(
      and(
        eq(events.companyId, companyId),
        isTaskPlacementEvent,
        sql`${boardIdsOfTaskPlacement} @> ARRAY[${boardId}::text]`,
        sql`(
          (${events.type} in ('task.created', 'task.imported')
            and (${events.payload}#>>'{after,boardId}' = ${boardId}
              or ${events.payload}#>>'{before,boardId}' = ${boardId}))
          or (${events.type} = 'task.moved'
            and (${events.payload}->>'toBoardId' = ${boardId}
              or ${events.payload}->>'fromBoardId' = ${boardId}))
          or (${events.type} = 'task.deleted' and ${events.payload}->>'boardId' = ${boardId})
        )`,
      ),
    );
  return [...new Set([...current, ...rows.map((row) => row.id)])];
}

/**
 * `column` is one of `ids`, with the ids sent as one array parameter: one statement for a sprint
 * of any size, looked up id by id through the column's index. `inArray` sends a bind parameter
 * per id, and PostgreSQL takes at most 65,535 in a statement.
 */
function isAnyOf(column: AnyPgColumn, ids: string[]): SQL {
  return sql`${column} = any(${sql.param(ids)}::char(26)[])`;
}

function bySeq(first: EventRow, second: EventRow): number {
  return first.seq - second.seq;
}

/**
 * Each task's events in the order they were written. Put in order here, task by task, rather than
 * by the database: on a big board that is tens of thousands of rows, which PostgreSQL sorted on
 * disk (docs/reports/2026-12-10-sprint-screens-load.md).
 */
function byTask(rows: EventRow[]): Map<string, EventRow[]> {
  const eventsOf = new Map<string, EventRow[]>();
  for (const row of rows) {
    const taskEventRows = eventsOf.get(row.entityId) ?? [];
    taskEventRows.push(row);
    eventsOf.set(row.entityId, taskEventRows);
  }
  for (const taskEventRows of eventsOf.values()) taskEventRows.sort(bySeq);
  return eventsOf;
}

/**
 * Each task's events that the charts draw from (`isTaskChartEvent`, through
 * `events_task_chart_idx`), without descriptions, in no particular order (`byTask` orders them).
 */
async function chartEvents(db: Db, taskIds: string[]): Promise<EventRow[]> {
  return db
    .select({
      type: events.type,
      entityId: events.entityId,
      payload: payloadWithoutDescription,
      occurredAt: events.occurredAt,
      seq: events.seq,
    })
    .from(events)
    .where(and(isAnyOf(events.entityId, taskIds), isTaskChartEvent));
}

/**
 * For each of these imported tasks, the first event of its history made here, of the types the
 * charts read whole: everything before it is the import's (history-from-events.ts). Read apart
 * because it may be a description save, which `chartEvents` leaves out. Its type and place are
 * found without reading any payload; only the one event found is read.
 */
async function firstEventsMadeHere(db: Db, taskIds: string[]): Promise<EventRow[]> {
  if (!taskIds.length) return [];
  const firstSeqs = db
    .select({ seq: min(events.seq) })
    .from(events)
    .where(
      and(
        isAnyOf(events.entityId, taskIds),
        eq(events.entityType, 'task'),
        inArray(events.type, MADE_HERE_TYPES),
      ),
    )
    .groupBy(events.entityId);
  return db
    .select({
      type: events.type,
      entityId: events.entityId,
      payload: payloadWithoutDescription,
      occurredAt: events.occurredAt,
      seq: events.seq,
    })
    .from(events)
    .where(inArray(events.seq, firstSeqs));
}

/**
 * The events each task's history is built from (history-from-events.ts), in the order they were
 * written. What is left out (description saves and other changes that move no task and change no
 * estimate or title) adds no change to a history, except as the first change made here to an
 * imported task, which is read for those tasks.
 */
async function taskEvents(db: Db, taskIds: string[]): Promise<Map<string, EventRow[]>> {
  if (!taskIds.length) return new Map();
  const eventsOf = byTask(await chartEvents(db, taskIds));
  const imported = [...eventsOf]
    .filter(([, taskEventRows]) => isImportCreation(taskEventRows[0]))
    .map(([taskId]) => taskId);
  for (const first of await firstEventsMadeHere(db, imported)) {
    const taskEventRows = eventsOf.get(first.entityId)!;
    if (taskEventRows.some((row) => row.seq === first.seq)) continue;
    taskEventRows.push(first);
    taskEventRows.sort(bySeq);
  }
  return eventsOf;
}

/**
 * When time was first recorded on each task: the start of its first timed stretch, else (time
 * added by hand or imported has no start) noon UTC of its first worked day, which is that same
 * day in every Brazilian time zone.
 */
async function firstWorkedAt(db: Db, taskIds: string[]): Promise<Map<string, Date>> {
  if (!taskIds.length) return new Map();
  const rows = await db
    .select({
      taskId: timeEntries.taskId,
      firstStartedAt: min(timeEntries.startedAt),
      firstWorkedOn: min(timeEntries.workedOn),
    })
    .from(timeEntries)
    .where(isAnyOf(timeEntries.taskId, taskIds))
    .groupBy(timeEntries.taskId);
  const firstWorked = new Map<string, Date>();
  for (const row of rows) {
    const fromDay = row.firstWorkedOn ? new Date(`${row.firstWorkedOn}T12:00:00.000Z`) : null;
    const earliest = [row.firstStartedAt, fromDay]
      .filter((date): date is Date => date instanceof Date)
      .sort((first, second) => first.getTime() - second.getTime())[0];
    if (earliest) firstWorked.set(row.taskId, earliest);
  }
  return firstWorked;
}

/** The task's last title its events gave it, for a task deleted since. */
function titleFromEvents(taskEventRows: EventRow[]): { title: string; number: number } {
  let title = '';
  let number = 0;
  for (const event of taskEventRows) {
    const payload = event.payload as NamingPayload;
    title = payload.snapshot?.title ?? payload.after?.title ?? title;
    number = payload.number ?? payload.after?.number ?? number;
  }
  return { title, number };
}

/** The earlier of two moments, either of which may be missing. */
function earliest(first: Date | null | undefined, second: Date | null): Date | null {
  if (!first) return second;
  if (!second) return first;
  return first < second ? first : second;
}

export async function boardTaskHistories(
  db: Db,
  companyId: string,
  boardId: string,
  boardStageIds: Set<string>,
): Promise<BoardTasks> {
  const rows: TaskRow[] = await db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      stageId: tasks.stageId,
      enteredStageAt: tasks.enteredStageAt,
      createdAt: tasks.createdAt,
      desiredStartAt: tasks.desiredStartAt,
      desiredDueAt: tasks.desiredDueAt,
      runrunitStartedAt: tasks.runrunitStartedAt,
      runrunitClosedAt: tasks.runrunitClosedAt,
    })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.boardId, boardId)));
  const rowOf = new Map(rows.map((row) => [row.id, row]));

  const taskIds = await taskIdsEverOnBoard(db, companyId, boardId, [...rowOf.keys()]);
  const eventsOf = await taskEvents(db, taskIds);
  const worked = await firstWorkedAt(db, [...rowOf.keys()]);
  const onBoard = (stageId: string | undefined) =>
    stageId !== undefined && boardStageIds.has(stageId) ? stageId : null;

  const histories = taskIds.map((taskId): TaskHistory => {
    const taskEventRows = eventsOf.get(taskId) ?? [];
    const row = rowOf.get(taskId);
    const named = row ?? titleFromEvents(taskEventRows);
    return {
      taskId,
      number: named.number,
      title: named.title,
      changes: changesFromEvents(taskEventRows, row, onBoard),
      // Runrun.it's start date is when time was first recorded on the task there.
      firstWorkedAt: earliest(worked.get(taskId), row?.runrunitStartedAt ?? null),
    };
  });

  return {
    histories,
    desiredStartDates: rows.flatMap((row) => row.desiredStartAt ?? []),
    desiredDueDates: rows.flatMap((row) => row.desiredDueAt ?? []),
  };
}
