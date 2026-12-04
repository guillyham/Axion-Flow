// The numbers behind a person's capacity block in the sprint Capacidade (owner's design "B",
// 2026-12-03): how full the occupancy ring is and in which colour, each task's bar of worked and
// still to do, the top tasks shown, and what a suggestion would make the period. The hours come from
// the API; this only turns them into percentages and parts.
import type { CapacityTaskLoad } from '@rr/shared';

/** The ring turns to the warning colour from this occupancy, and to danger above 100%. */
export const WARNING_PERCENT = 80;

export type OccupancyLevel = 'ok' | 'warning' | 'danger';

/** Allocated over capacity as a whole percentage; null when the period holds no hours at all. */
export function occupancyPercent(allocatedMinutes: number, capacityMinutes: number): number | null {
  if (capacityMinutes <= 0) return null;
  return Math.round((Math.max(0, allocatedMinutes) / capacityMinutes) * 100);
}

/** The colour step for an occupancy. With no capacity, any work at all is over it. */
export function occupancyLevel(allocatedMinutes: number, capacityMinutes: number): OccupancyLevel {
  const percent = occupancyPercent(allocatedMinutes, capacityMinutes);
  if (percent === null) return allocatedMinutes > 0 ? 'danger' : 'ok';
  if (percent > 100) return 'danger';
  if (percent >= WARNING_PERCENT) return 'warning';
  return 'ok';
}

/** How much of the ring to fill, from 0 to 1: a full ring once the capacity is reached. */
export function ringFill(allocatedMinutes: number, capacityMinutes: number): number {
  if (capacityMinutes <= 0) return allocatedMinutes > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, allocatedMinutes) / capacityMinutes);
}

export type TaskProgressParts = { workedPercent: number; remainingPercent: number };

/**
 * A task's bar is the task itself, like the card's time bar (owner, 2026-12-03: "the remaining
 * portion of the bar should all be with the style, not empty"): the hours worked fill it solid
 * and what is left of the estimate fills the rest striped, so an open task always fills the whole
 * bar. Past the estimate it is all worked; a delivered task leaves the unused part empty, as
 * nothing is left to do; without an estimate, any time worked fills it.
 */
export function taskProgressParts(task: CapacityTaskLoad): TaskProgressParts {
  const estimate = task.estimateMinutes;
  if (estimate === null || estimate <= 0)
    return { workedPercent: task.workedMinutes > 0 ? 100 : 0, remainingPercent: 0 };
  const workedPercent = Math.min(100, (task.workedMinutes / estimate) * 100);
  const remainingPercent = Math.min(
    100 - workedPercent,
    ((task.remainingMinutes ?? 0) / estimate) * 100,
  );
  return { workedPercent, remainingPercent };
}

export type TopTasks = {
  shown: CapacityTaskLoad[];
  /** The tasks left out of `shown`: how many, their minutes, and those split as on each row. */
  rest: { count: number; minutes: number; workedMinutes: number; remainingMinutes: number };
};

/** The `limit` biggest tasks (the API sends them biggest first) and a summary of the others. */
export function topTasks(tasks: readonly CapacityTaskLoad[], limit = 3): TopTasks {
  const rest = { count: 0, minutes: 0, workedMinutes: 0, remainingMinutes: 0 };
  for (const task of tasks.slice(limit)) {
    rest.count += 1;
    rest.minutes += task.allocatedMinutes;
    rest.workedMinutes += task.allocatedWorkedMinutes;
    rest.remainingMinutes += task.allocatedRemainingMinutes;
  }
  return { shown: tasks.slice(0, limit), rest };
}

export type Projection = { percent: number; passes: boolean };

/**
 * What the period's occupancy becomes if a suggested task is assigned ("fica 88%"), and whether
 * that passes the capacity ("passa: 105%"). Null when the period holds no hours.
 */
export function projectedOccupancy(
  allocatedMinutes: number,
  estimateMinutes: number,
  capacityMinutes: number,
): Projection | null {
  const percent = occupancyPercent(allocatedMinutes + estimateMinutes, capacityMinutes);
  if (percent === null) return null;
  return { percent, passes: percent > 100 };
}

export type ProjectionBar = {
  /** The person's occupancy now, as part of the bar (never past its end). */
  nowPercent: number;
  /** What the task adds, as part of the bar after `nowPercent`. */
  addedPercent: number;
  /** Whole percentages for the words: "20% → 29%". */
  before: number;
  after: number;
  passes: boolean;
};

/**
 * A suggestion's bar (owner, 2026-12-03): the occupancy now, solid, and what assigning the task
 * adds, striped, as the task bars above show work still to do. Null when the period holds no hours.
 */
export function projectionBar(
  allocatedMinutes: number,
  estimateMinutes: number,
  capacityMinutes: number,
): ProjectionBar | null {
  const before = occupancyPercent(allocatedMinutes, capacityMinutes);
  const projection = projectedOccupancy(allocatedMinutes, estimateMinutes, capacityMinutes);
  if (before === null || projection === null) return null;
  const nowPercent = ringFill(allocatedMinutes, capacityMinutes) * 100;
  const addedPercent = Math.min(100 - nowPercent, (estimateMinutes / capacityMinutes) * 100);
  return {
    nowPercent,
    addedPercent,
    before,
    after: projection.percent,
    passes: projection.passes,
  };
}
