// What the sprint charts replay: each task's life on one board, as a list of dated changes taken
// from the `events` history (built in task-histories.ts, replayed in daily-series.ts and
// cycle-times.ts). Kept free of the database so the replay can be tested on its own.
import type { StageTimeBehaviour } from '@rr/shared';

/** A column of the board the charts are for, in board order. */
export type ChartStage = { id: string; name: string; timeBehaviour: StageTimeBehaviour };

/**
 * The column of an imported task before Runrun.it delivered it: the import only says when it was
 * created and when it was closed, not where it sat in between. Counted as open work, in a band of
 * its own in the cumulative flow, so the chart never claims a column it does not know.
 */
export const UNRECORDED_STAGE = 'unrecorded';

/**
 * One change to a task. `placed`: it entered a column of this board (`stageId`), or left the
 * board (`stageId` null: moved to another board, or deleted). `estimated`: its estimate became
 * `estimateMinutes` (null: none).
 */
export type TaskChange =
  | { kind: 'placed'; at: Date; stageId: string | null }
  | { kind: 'estimated'; at: Date; estimateMinutes: number | null };

/**
 * A task that was on the board at some point. `changes` in the order they happened.
 * `firstWorkedAt`: the start of the first time recorded on it, for the cycle time of a task that
 * never passed through a working column here (an imported one).
 */
export type TaskHistory = {
  taskId: string;
  number: number;
  title: string;
  changes: TaskChange[];
  firstWorkedAt: Date | null;
};

/** Whether the column counts as delivered (spec §16: "Done" is a done stage). */
export function isDoneStage(stage: ChartStage | undefined): boolean {
  return stage?.timeBehaviour === 'done';
}

/** Whether the column is one where the task is being worked on: counting or paused time. */
export function isWorkingStage(stage: ChartStage | undefined): boolean {
  return stage?.timeBehaviour === 'counting' || stage?.timeBehaviour === 'paused';
}
