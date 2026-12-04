// Replays the tasks' changes day by day: where each task stood, and with what estimate, at the end
// of a day in the company's time zone. The daily series and the board's activity span both read
// the board this way, so they always agree on which day a change belongs to.
import { localDate } from '@rr/shared';
import type { TaskHistory } from './task-changes.js';

/** Where a task stands: its column on this board (null: not on the board) and its estimate. */
export type TaskState = { stageId: string | null; estimateMinutes: number | null };

type DatedChange = { day: string; change: TaskHistory['changes'][number] };

/**
 * A replay of the tasks' changes. `stateAtEndOf(day)` returns every task's state (same order as
 * `tasks`) once the changes of that day and before are applied; days must not go backwards, since
 * each call carries on from the last. The states are copies, safe to keep.
 */
export function replayTasks(tasks: TaskHistory[], timeZone: string) {
  const datedChanges: DatedChange[][] = tasks.map((task) =>
    task.changes.map((change) => ({ day: localDate(change.at, timeZone), change })),
  );
  const states: TaskState[] = tasks.map(() => ({ stageId: null, estimateMinutes: null }));
  const nextChange = tasks.map(() => 0);

  function stateAtEndOf(day: string): TaskState[] {
    datedChanges.forEach((changes, taskIndex) => {
      const state = states[taskIndex]!;
      while (nextChange[taskIndex]! < changes.length) {
        const dated = changes[nextChange[taskIndex]!]!;
        if (dated.day > day) break;
        if (dated.change.kind === 'placed') state.stageId = dated.change.stageId;
        else state.estimateMinutes = dated.change.estimateMinutes;
        nextChange[taskIndex]! += 1;
      }
    });
    return states.map((state) => ({ ...state }));
  }

  return { stateAtEndOf };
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
      const day = localDate(change.at, timeZone);
      if (firstDay === null || day < firstDay) firstDay = day;
      if (lastDay === null || day > lastDay) lastDay = day;
    }
    if (stageId !== null && !isDone(stageId)) hasOpenTasks = true;
  }

  if (firstDay === null || lastDay === null) return null;
  return { firstDay, lastDay, hasOpenTasks };
}
