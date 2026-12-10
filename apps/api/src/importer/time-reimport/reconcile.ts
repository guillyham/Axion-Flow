// One task's Runrun.it time, turned into the imported entries it should have here (design: time
// reimport; owner's choice of 2026-12-10 to import Runrun.it's Timesheet lines). Pure: no
// database, no files.
//
// Each line of the day report (person, task, day, stage, team) comes in as one entry for its
// timer seconds, marked with IMPORTED_TIMER_NOTE so the Timesheet says "Sim", and one for its
// typed seconds, both on the line's stage. Entries have no team, so lines differing only by team
// are added up. The totals here then equal Runrun.it's per person, task, day and stage, and every
// line that cannot come in is a finding with its reason.
import { IMPORTED_TIMER_NOTE } from '@rr/shared';
import { LAST_IMPORTED_DAY, type ReportRow } from './runrunit-time.js';

/** Everything Runrun.it says about one task's time: its day report lines. */
export type TaskTime = { runrunitTaskId: number; cells: ReportRow[] };

/** Our ids: the task's (null when it was never imported), people's and stages', by Runrun.it id. */
export type Ids = {
  taskId: string | null;
  userIds: ReadonlyMap<string, string>;
  stageIds: ReadonlyMap<number, string>;
};

/**
 * An imported entry the task should have. Imported entries have no clock times (Runrun.it's
 * reports have none); the fields are here to compare with stored rows.
 */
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
  'unknown_stage',
  'negative_time',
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

/** Seconds per person, day, stage and kind (timer or typed), adding up lines of other teams. */
type Totals = Map<
  string,
  { userId: string; day: string; stageId: string | null; note: string | null; seconds: number }
>;

function addLine(totals: Totals, userId: string, line: ReportRow, stageId: string | null) {
  for (const [note, seconds] of [
    [IMPORTED_TIMER_NOTE, line.automatic_time],
    [null, line.manual_time],
  ] as const) {
    if (seconds === 0) continue;
    const key = `${userId} ${line.date} ${stageId ?? ''} ${note ?? ''}`;
    const total = totals.get(key) ?? { userId, day: line.date, stageId, note, seconds: 0 };
    total.seconds += seconds;
    totals.set(key, total);
  }
}

/** The imported entries `task` should have, and what could not come in as Runrun.it has it. */
export function reconcileTask(
  task: TaskTime,
  ids: Ids,
): { wanted: WantedEntry[]; findings: Finding[] } {
  const runrunitTaskId = task.runrunitTaskId;
  const findings: Finding[] = [];
  const lines = task.cells.filter((line) => line.date <= LAST_IMPORTED_DAY && line.time !== 0);
  if (ids.taskId === null) {
    const seconds = lines.reduce((sum, line) => sum + line.time, 0);
    if (lines.length > 0) findings.push({ kind: 'unknown_task', runrunitTaskId, seconds });
    return { wanted: [], findings };
  }
  const totals: Totals = new Map();
  for (const line of lines) {
    const found = { runrunitTaskId, day: line.date, seconds: line.time };
    if (line.user_id === null) {
      findings.push({ kind: 'no_person', ...found });
      continue;
    }
    const userId = ids.userIds.get(line.user_id);
    if (userId === undefined) {
      findings.push({ kind: 'unknown_person', ...found, runrunitUserId: line.user_id });
      continue;
    }
    const stageId =
      line.task_status_id === null ? null : (ids.stageIds.get(line.task_status_id) ?? null);
    if (line.task_status_id !== null && stageId === null) {
      findings.push({
        kind: 'unknown_stage',
        ...found,
        runrunitUserId: line.user_id,
        detail: `stage ${line.task_status_id}`,
      });
    }
    addLine(totals, userId, line, stageId);
  }
  const wanted: WantedEntry[] = [];
  for (const total of totals.values()) {
    if (total.seconds < 0) {
      findings.push({
        kind: 'negative_time',
        runrunitTaskId,
        day: total.day,
        seconds: total.seconds,
      });
      continue;
    }
    wanted.push({
      userId: total.userId,
      workedOn: total.day,
      durationSeconds: total.seconds,
      startedAt: null,
      endedAt: null,
      stageId: total.stageId,
      note: total.note,
    });
  }
  return { wanted: sortEntries(wanted), findings };
}
