// Replays the tasks' changes day by day: where each task stood, and with what estimate, at the end
// of a day in the company's time zone. The daily series and the board's activity span both read
// the board this way, so they always agree on which day a change belongs to.
//
// The replay walks the changes in day order and touches only the tasks that changed on a day, so
// a long board's charts cost its changes, not its days times its tasks (a year of a 20,000-task
// board took seconds: docs/reports/2026-12-10-sprint-screens-load.md).
import type { TaskHistory } from './task-changes.js';
import { localDay } from './local-day.js';

/** Where a task stands: its column on this board (null: not on the board) and its estimate. */
export type TaskState = { stageId: string | null; estimateMinutes: number | null };

/** A task changed on the day asked for: its index in `tasks` and its state when the day began. */
export type TouchedTask = { index: number; before: TaskState };

type DatedChange = { day: string; taskIndex: number; change: TaskHistory['changes'][number] };

/**
 * Every change with the day it takes effect, in the order the replay applies them. A change
 * takes effect on its own day, or on a later change's day when one listed before it in the
 * task's history is dated later (histories come in time order, so that is only a safeguard): a
 * task's changes are always applied in the order its history lists them.
 */
function changesInDayOrder(tasks: TaskHistory[], timeZone: string): DatedChange[] {
  const dated: DatedChange[] = [];
  tasks.forEach((task, taskIndex) => {
    let latestDay = '';
    for (const change of task.changes) {
      const day = localDay(change.at, timeZone);
      if (day > latestDay) latestDay = day;
      dated.push({ day: latestDay, taskIndex, change });
    }
  });
  // Stable: on one day, each task's changes stay in its history's order.
  return dated.sort((first, second) => compareDays(first.day, second.day));
}

function compareDays(first: string, second: string): number {
  if (first < second) return -1;
  if (first > second) return 1;
  return 0;
}

/**
 * A replay of the tasks' changes. Days asked for must not go backwards, since each call carries
 * on from the last. `states` is every task's state now (same order as `tasks`), changed in place
 * as the replay goes on: copy what must be kept.
 */
export function replayTasks(tasks: TaskHistory[], timeZone: string) {
  const changes = changesInDayOrder(tasks, timeZone);
  const states: TaskState[] = tasks.map(() => ({ stageId: null, estimateMinutes: null }));
  let next = 0;

  /** Applies the changes up to the end of `day`; returns the tasks they changed, once each. */
  function advanceTo(day: string): TouchedTask[] {
    const touched = new Map<number, TaskState>();
    while (next < changes.length && changes[next]!.day <= day) {
      const { taskIndex, change } = changes[next]!;
      const state = states[taskIndex]!;
      if (!touched.has(taskIndex)) touched.set(taskIndex, { ...state });
      if (change.kind === 'placed') state.stageId = change.stageId;
      else state.estimateMinutes = change.estimateMinutes;
      next += 1;
    }
    return [...touched].map(([index, before]) => ({ index, before }));
  }

  /** Every task's state once the changes of `day` and before are applied, as copies. */
  function stateAtEndOf(day: string): TaskState[] {
    advanceTo(day);
    return states.map((state) => ({ ...state }));
  }

  return { states: states as readonly Readonly<TaskState>[], advanceTo, stateAtEndOf };
}

/**
 * The first and last day anything happened to the board's tasks while they were on it (arriving,
 * moving, leaving, estimates changed), and whether any task is still open at the end. Null when no
 * task was ever on the board.
 */
export function boardActivity(
  tasks: TaskHistory[],
  timeZone: string,
  isDone: (stageId: string) => boolean,
): { firstDay: string; lastDay: string; hasOpenTasks: boolean } | null {
  let firstDay: string | null = null;
  let lastDay: string | null = null;
  let hasOpenTasks = false;

  for (const task of tasks) {
    let stageId: string | null = null;
    for (const change of task.changes) {
      const wasOnBoard = stageId !== null;
      if (change.kind === 'placed') stageId = change.stageId;
      if (!wasOnBoard && stageId === null) continue;
      const day = localDay(change.at, timeZone);
      if (firstDay === null || day < firstDay) firstDay = day;
      if (lastDay === null || day > lastDay) lastDay = day;
    }
    if (stageId !== null && !isDone(stageId)) hasOpenTasks = true;
  }

  if (firstDay === null || lastDay === null) return null;
  return { firstDay, lastDay, hasOpenTasks };
}
