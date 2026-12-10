// Turns one task's events into its dated changes on one board (task-changes.ts), for the sprint
// charts. Kept free of the database so it can be tested on its own; task-histories.ts reads the
// events and the task row and hands them here.
//
// A task made here is read event by event: each one is dated when it happened.
//
// An imported task is different. Its `task.imported` events are written when the import runs,
// which may be months after what they describe, and they only say what the task looks like in
// Runrun.it at that moment: its column now, its estimate now, when Runrun.it created it. So the
// part of its history the import wrote (every event up to the first one made here) is not read
// by date. It is rebuilt from Runrun.it's real dates on the row instead:
// - the task is on the board from its Runrun.it creation, with the estimate the import gave it
//   (the only one known; Runrun.it's earlier estimates are not imported);
// - a task Runrun.it closed sat, until its close date (`runrunit_closed_at`), in a column nobody
//   recorded (`UNRECORDED_STAGE`), and from then on in the column it was imported into. Rows
//   imported before the close date was kept fall back to when the task entered its column.
// Whatever happened here after the import is read by date as usual. This keeps `events` as it
// is (it is permanent history; nothing is backdated into it) and needs no second copy of the
// dates: the row already holds them for the reports too.
import { UNRECORDED_STAGE, type TaskChange } from './task-changes.js';

/** One event of the task, as the charts read it. */
export type HistoryEvent = { type: string; payload: unknown; occurredAt: Date };

/** What the task row says about when things happened (the task as it is now). */
export type TaskRowDates = {
  createdAt: Date;
  stageId: string;
  enteredStageAt: Date;
  runrunitClosedAt: Date | null;
};

/** Says whether a stage is a column of this board: its id when it is, else null (off the board). */
export type OnBoard = (stageId: string | undefined) => string | null;

/** The parts of the task events' payloads the charts read (packages/shared/src/events.ts). */
type TaskSide = { stageId?: string; estimateMinutes?: number | null; createdAt?: string };
type TaskPayload = { before?: TaskSide | null; after?: TaskSide; toStageId?: string };

function payloadOf(event: HistoryEvent): TaskPayload {
  return event.payload as TaskPayload;
}

/** Whether the event is the import that created the task (its first, for an imported task). */
export function isImportCreation(event: HistoryEvent | undefined): boolean {
  return event?.type === 'task.imported' && !payloadOf(event).before;
}

function byTime(first: TaskChange, second: TaskChange): number {
  return first.at.getTime() - second.at.getTime();
}

/** The changes one event made here makes to the task's place on this board and its estimate. */
function changesOfEvent(event: HistoryEvent, onBoard: OnBoard): TaskChange[] {
  const payload = payloadOf(event);
  const after = payload.after ?? {};
  const at = event.occurredAt;
  const changes: TaskChange[] = [];

  if (event.type === 'task.created') {
    changes.push({ kind: 'placed', at, stageId: onBoard(after.stageId) });
    changes.push({ kind: 'estimated', at, estimateMinutes: after.estimateMinutes ?? null });
    return changes;
  }
  if (event.type === 'task.moved') {
    changes.push({ kind: 'placed', at, stageId: onBoard(payload.toStageId) });
  }
  // A re-import after work here began: dated when it ran, like any change made here.
  if (event.type === 'task.imported' && after.stageId !== undefined) {
    changes.push({ kind: 'placed', at, stageId: onBoard(after.stageId) });
  }
  if (
    (event.type === 'task.updated' || event.type === 'task.imported') &&
    'estimateMinutes' in after
  ) {
    changes.push({ kind: 'estimated', at, estimateMinutes: after.estimateMinutes ?? null });
  }
  if (event.type === 'task.deleted') changes.push({ kind: 'placed', at, stageId: null });
  return changes;
}

/** Where the import left the task (its last column and estimate) and when Runrun.it created it. */
function importedState(importEvents: HistoryEvent[]) {
  let stageId: string | undefined;
  let estimateMinutes: number | null = null;
  let createdAt = importEvents[0]!.occurredAt;
  for (const [index, event] of importEvents.entries()) {
    const after = payloadOf(event).after ?? {};
    if (index === 0 && after.createdAt) createdAt = new Date(after.createdAt);
    if (after.stageId !== undefined) stageId = after.stageId;
    if ('estimateMinutes' in after) estimateMinutes = after.estimateMinutes ?? null;
  }
  return { stageId, estimateMinutes, createdAt };
}

/**
 * When the task got into the column the import put it in: Runrun.it's close date, else (an older
 * import) when the row says it entered its column, if nothing here moved it since; else at its
 * creation. Never before its creation, nor after the first thing that happened here.
 */
function arrivalAt(
  stageId: string | undefined,
  createdAt: Date,
  row: TaskRowDates | undefined,
  laterChanges: TaskChange[],
): Date {
  const movedHere = laterChanges.some((change) => change.kind === 'placed');
  let arrival = createdAt;
  if (row?.runrunitClosedAt) arrival = row.runrunitClosedAt;
  else if (row && !movedHere && row.stageId === stageId) arrival = row.enteredStageAt;

  const firstLater = laterChanges[0]?.at;
  if (firstLater && arrival > firstLater) arrival = firstLater;
  return arrival < createdAt ? createdAt : arrival;
}

/** The imported part of the task's life, from Runrun.it's dates (see the top of the file). */
function importedLife(
  importEvents: HistoryEvent[],
  row: TaskRowDates | undefined,
  onBoard: OnBoard,
  laterChanges: TaskChange[],
): TaskChange[] {
  const { stageId, estimateMinutes, createdAt } = importedState(importEvents);
  const estimate: TaskChange = { kind: 'estimated', at: createdAt, estimateMinutes };
  const column = onBoard(stageId);
  if (column === null) return [estimate];

  const arrivedAt = arrivalAt(stageId, createdAt, row, laterChanges);
  if (arrivedAt.getTime() === createdAt.getTime()) {
    return [{ kind: 'placed', at: createdAt, stageId: column }, estimate];
  }
  return [
    { kind: 'placed', at: createdAt, stageId: UNRECORDED_STAGE },
    estimate,
    { kind: 'placed', at: arrivedAt, stageId: column },
  ];
}

/**
 * The task's dated changes on this board, in the order they happened. `events` in the order they
 * were written; `row` is the task's row (absent for a task deleted since).
 */
export function changesFromEvents(
  events: HistoryEvent[],
  row: TaskRowDates | undefined,
  onBoard: OnBoard,
): TaskChange[] {
  if (!isImportCreation(events[0])) {
    const changes = events.flatMap((event) => changesOfEvent(event, onBoard)).sort(byTime);
    // A task with no event that placed it (written straight to the table): there since creation.
    if (row && !changes.some((change) => change.kind === 'placed')) {
      return [{ kind: 'placed', at: row.createdAt, stageId: onBoard(row.stageId) }, ...changes];
    }
    return changes;
  }

  const firstMadeHere = events.findIndex((event) => event.type !== 'task.imported');
  const importCount = firstMadeHere === -1 ? events.length : firstMadeHere;
  const laterChanges = events
    .slice(importCount)
    .flatMap((event) => changesOfEvent(event, onBoard))
    .sort(byTime);
  const imported = importedLife(events.slice(0, importCount), row, onBoard, laterChanges);
  return [...imported, ...laterChanges].sort(byTime);
}
