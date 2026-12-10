// One task's Runrun.it time, turned into the imported entries it should have here (design: time
// reimport, sections 2–4). Pure: no database, no files.
//
// Runrun.it's day report is the reference, cell by cell (a person's seconds on the task on a day,
// timer and typed apart). Timer periods that add up to a cell's timer seconds come in one by one
// with their clock times; typed entries that add up to its typed seconds come in one by one with
// their stage. Otherwise the cell's own total comes in, and a finding says so. So the totals here
// equal the report's wherever the task and the person are known, and every gap has a reason.
import { IMPORTED_TIMER_DAY_NOTE, localDate } from '@rr/shared';
import {
  LAST_IMPORTED_DAY,
  type ReportRow,
  type TypedEntry,
  type WorkPeriod,
} from './runrunit-time.js';

/** Everything Runrun.it says about one task's time. */
export type TaskTime = {
  runrunitTaskId: number;
  cells: ReportRow[];
  periods: WorkPeriod[];
  typed: TypedEntry[];
  /**
   * Whether the fetch saved the task's timer periods and typed entries (or Runrun.it refused them,
   * which leaves the day totals). Not fetched: the time is listed, never guessed.
   */
  fetched: { periods: boolean; typed: boolean };
};

/** Our ids: the task's (null when it was never imported), people's and stages', by Runrun.it id. */
export type Ids = {
  taskId: string | null;
  userIds: ReadonlyMap<string, string>;
  stageIds: ReadonlyMap<number, string>;
};

/** An imported entry the task should have. Times are UTC ISO strings. */
export type WantedEntry = {
  userId: string;
  workedOn: string;
  durationSeconds: number;
  startedAt: string | null;
  endedAt: string | null;
  stageId: string | null;
  note: string | null;
};

export const findingKinds = [
  'unknown_task',
  'unknown_person',
  'no_person',
  'not_fetched',
  'after_cutoff',
  'timer_fallback',
  'typed_fallback',
  'negative_typed',
  'no_report_cell',
] as const;

/** Something not written as Runrun.it has it, and why. `seconds` is what it is about. */
export type Finding = {
  kind: (typeof findingKinds)[number];
  runrunitTaskId: number;
  runrunitUserId?: string;
  day?: string;
  seconds: number;
  detail?: string;
};

type DayKey = string;
const keyOf = (runrunitUserId: string | null, day: string): DayKey =>
  `${runrunitUserId ?? ''} ${day}`;

/** Items grouped by person and day, each Runrun.it id once (answers can overlap). */
function byPersonAndDay<T extends { id: number; user_id: string | null }>(
  items: T[],
  dayOf: (item: T) => string,
): Map<DayKey, T[]> {
  const seen = new Set<number>();
  const groups = new Map<DayKey, T[]>();
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const key = keyOf(item.user_id, dayOf(item));
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const utc = (time: string | null) => (time === null ? null : new Date(time).toISOString());

/** The timer part of one cell: its periods, or its total when they do not add up. */
function timerEntries(
  cell: ReportRow,
  userId: string,
  periods: WorkPeriod[],
  findings: Finding[],
  taskId: number,
): WantedEntry[] {
  const counted = sum(periods.map((period) => period.worked_time));
  const malformed = periods.some(
    (period) =>
      period.worked_time < 0 ||
      (period.end !== null && Date.parse(period.end) < Date.parse(period.start)),
  );
  if (counted === cell.automatic_time && !malformed) {
    return periods
      .filter((period) => period.worked_time > 0)
      .map((period) => ({
        userId,
        workedOn: cell.date,
        durationSeconds: period.worked_time,
        startedAt: utc(period.start),
        endedAt: utc(period.end),
        stageId: null,
        note: null,
      }));
  }
  findings.push({
    kind: 'timer_fallback',
    runrunitTaskId: taskId,
    runrunitUserId: cell.user_id ?? undefined,
    day: cell.date,
    seconds: cell.automatic_time,
    detail: malformed
      ? 'a timer period ends before it starts or counts negative time'
      : `timer periods add up to ${counted} s`,
  });
  if (cell.automatic_time <= 0) return [];
  return [dayTotal(userId, cell.date, cell.automatic_time, null, IMPORTED_TIMER_DAY_NOTE)];
}

function dayTotal(
  userId: string,
  workedOn: string,
  durationSeconds: number,
  stageId: string | null,
  note: string | null,
): WantedEntry {
  return { userId, workedOn, durationSeconds, startedAt: null, endedAt: null, stageId, note };
}

/** The one stage all `entries` share, or null. */
function sharedStage(entries: TypedEntry[], ids: Ids): string | null {
  const stages = new Set(
    entries.map((entry) => ids.stageIds.get(entry.board_stage_id ?? -1) ?? null),
  );
  return stages.size === 1 ? [...stages][0]! : null;
}

/**
 * The typed part of one cell: its entries, or its total when they do not add up. Our schema keeps
 * negative seconds for time typed here only, so a cell with time taken off comes in as one net
 * entry, and a negative net does not come in.
 */
function typedEntries(
  cell: ReportRow,
  userId: string,
  entries: TypedEntry[],
  ids: Ids,
  findings: Finding[],
  taskId: number,
): WantedEntry[] {
  const found = {
    runrunitTaskId: taskId,
    runrunitUserId: cell.user_id ?? undefined,
    day: cell.date,
  };
  if (cell.manual_time < 0) {
    findings.push({ kind: 'negative_typed', ...found, seconds: cell.manual_time });
    return [];
  }
  const counted = sum(entries.map((entry) => entry.seconds));
  if (counted !== cell.manual_time) {
    findings.push({
      kind: 'typed_fallback',
      ...found,
      seconds: cell.manual_time,
      detail: `typed entries add up to ${counted} s`,
    });
    return cell.manual_time > 0 ? [dayTotal(userId, cell.date, cell.manual_time, null, null)] : [];
  }
  if (entries.some((entry) => entry.seconds < 0)) {
    return cell.manual_time > 0
      ? [dayTotal(userId, cell.date, cell.manual_time, sharedStage(entries, ids), null)]
      : [];
  }
  return entries
    .filter((entry) => entry.seconds > 0)
    .map((entry) =>
      dayTotal(
        userId,
        cell.date,
        entry.seconds,
        ids.stageIds.get(entry.board_stage_id ?? -1) ?? null,
        null,
      ),
    );
}

/** Leftover periods or typed entries on days the report has nothing for. */
function leftovers(
  groups: Map<DayKey, { user_id: string | null }[]>,
  secondsOf: (item: never) => number,
  taskId: number,
  findings: Finding[],
): void {
  for (const [key, items] of groups) {
    const [runrunitUserId, day] = key.split(' ');
    const seconds = sum(items.map((item) => secondsOf(item as never)));
    if (seconds === 0) continue;
    const kind = day! > LAST_IMPORTED_DAY ? 'after_cutoff' : 'no_report_cell';
    findings.push({
      kind,
      runrunitTaskId: taskId,
      runrunitUserId: runrunitUserId || undefined,
      day,
      seconds,
    });
  }
}

const entryOrder = (a: WantedEntry, b: WantedEntry) =>
  a.userId.localeCompare(b.userId) ||
  a.workedOn.localeCompare(b.workedOn) ||
  (a.startedAt ?? '').localeCompare(b.startedAt ?? '') ||
  a.durationSeconds - b.durationSeconds ||
  (a.stageId ?? '').localeCompare(b.stageId ?? '') ||
  (a.note ?? '').localeCompare(b.note ?? '');

/** Sorts entries the one way they are compared with the database's (`reimport-command.ts`). */
export function sortEntries(entries: WantedEntry[]): WantedEntry[] {
  return [...entries].sort(entryOrder);
}

/** The imported entries `task` should have, and what could not come in as Runrun.it has it. */
export function reconcileTask(
  task: TaskTime,
  ids: Ids,
  timeZone: string,
): { wanted: WantedEntry[]; findings: Finding[] } {
  const taskId = task.runrunitTaskId;
  const findings: Finding[] = [];
  const cells = task.cells.filter((cell) => cell.date <= LAST_IMPORTED_DAY);
  if (ids.taskId === null) {
    const seconds = sum(cells.map((cell) => cell.time));
    if (seconds !== 0) findings.push({ kind: 'unknown_task', runrunitTaskId: taskId, seconds });
    return { wanted: [], findings };
  }
  const periods = byPersonAndDay(task.periods, (period) =>
    localDate(new Date(period.start), timeZone),
  );
  const typed = byPersonAndDay(task.typed, (entry) => entry.date_to_apply);
  const wanted: WantedEntry[] = [];
  for (const cell of cells) {
    const key = keyOf(cell.user_id, cell.date);
    const cellPeriods = periods.get(key) ?? [];
    const cellTyped = typed.get(key) ?? [];
    periods.delete(key);
    typed.delete(key);
    if (cell.user_id === null) {
      if (cell.time !== 0)
        findings.push({
          kind: 'no_person',
          runrunitTaskId: taskId,
          day: cell.date,
          seconds: cell.time,
        });
      continue;
    }
    const userId = ids.userIds.get(cell.user_id);
    if (userId === undefined) {
      if (cell.time !== 0) {
        findings.push({
          kind: 'unknown_person',
          runrunitTaskId: taskId,
          runrunitUserId: cell.user_id ?? undefined,
          day: cell.date,
          seconds: cell.time,
        });
      }
      continue;
    }
    const found = { runrunitTaskId: taskId, runrunitUserId: cell.user_id, day: cell.date };
    if (cell.automatic_time !== 0 && !task.fetched.periods) {
      findings.push({
        kind: 'not_fetched',
        ...found,
        seconds: cell.automatic_time,
        detail: 'timer periods',
      });
    } else if (cell.automatic_time !== 0 || cellPeriods.length > 0) {
      wanted.push(...timerEntries(cell, userId, cellPeriods, findings, taskId));
    }
    if (cell.manual_time !== 0 && !task.fetched.typed) {
      findings.push({
        kind: 'not_fetched',
        ...found,
        seconds: cell.manual_time,
        detail: 'typed entries',
      });
    } else if (cell.manual_time !== 0 || cellTyped.length > 0) {
      wanted.push(...typedEntries(cell, userId, cellTyped, ids, findings, taskId));
    }
  }
  leftovers(periods, (period: WorkPeriod) => period.worked_time, taskId, findings);
  leftovers(typed, (entry: TypedEntry) => entry.seconds, taskId, findings);
  return { wanted: sortEntries(wanted), findings };
}
