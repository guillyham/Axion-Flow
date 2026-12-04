// The project page's small Burnup (Estatísticas): for each day, how many tasks the project had by
// its end and how many of them were delivered. A long project is drawn with fewer points (one every
// few days), always ending on the last day, so the chart stays light whatever the project's age.
import type { BurnupPoint } from '@rr/shared';
import { addDays, daysBetween } from '../charts/calendar-days.js';

/** At most this many points; more would not show on a chart a few hundred pixels wide. */
export const BURNUP_MAX_POINTS = 120;

/** One task as the Burnup needs it: the day it was created and, if delivered, the day it was. */
export type BurnupTask = { createdOn: string; deliveredOn: string | null };

/**
 * The points from `firstDay` to `lastDay`, both included. Nothing before the first day is lost:
 * a task created earlier counts from the first point.
 */
export function burnupPoints(
  tasks: readonly BurnupTask[],
  firstDay: string,
  lastDay: string,
  maxPoints = BURNUP_MAX_POINTS,
): BurnupPoint[] {
  const span = Math.max(0, daysBetween(firstDay, lastDay));
  const step = Math.max(1, Math.ceil((span + 1) / maxPoints));
  const days: string[] = [];
  for (let back = 0; back <= span; back += step) days.unshift(addDays(lastDay, -back));
  return days.map((day) => ({
    day,
    total: tasks.filter((task) => task.createdOn <= day).length,
    delivered: tasks.filter((task) => task.deliveredOn !== null && task.deliveredOn <= day).length,
  }));
}
