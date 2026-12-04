// Tick server-counted timer snapshots only until their working-window boundary; never add idle time.
import type { TimerProjection } from '@rr/shared';

export function runningSeconds(
  startedAt: string,
  projection: TimerProjection | undefined,
  nowMs: number,
): number {
  if (!projection)
    return Math.max(0, Math.floor(nowMs / 1000) - Math.floor(Date.parse(startedAt) / 1000));
  return projection.seconds + countedSinceSnapshot(projection, nowMs);
}

/** Seconds the timer counted after its snapshot (`asOf`), up to the end of its working window. */
export function countedSinceSnapshot(projection: TimerProjection, nowMs: number): number {
  const until = projection.countingUntil;
  if (until === null) return 0;
  return Math.max(
    0,
    Math.floor(Math.min(nowMs, Date.parse(until)) / 1000) -
      Math.floor(Date.parse(projection.asOf) / 1000),
  );
}

export function timerIsCounting(
  projection: TimerProjection | undefined,
  nowMs = Date.now(),
): boolean {
  return (
    projection === undefined ||
    (projection.countingUntil !== null && Date.parse(projection.countingUntil) > nowMs)
  );
}

/**
 * While a timer runs, how long before its time is asked for again. A snapshot ticks by itself
 * until its working-window boundary (countingUntil), and live events bring every play, pause and
 * adjustment, so the only thing to ask for is the next boundary (lunch, the end of the shift),
 * when the server says whether it counts again. Past that, a check now and then, for a boundary
 * beyond the snapshot's horizon.
 */
export const TIMER_RECHECK_MS = 60 * 60_000;

/** Ask again just after the boundary, not just before it. */
const AFTER_BOUNDARY_MS = 50;

export function timerRefetchInterval(
  projections: readonly (TimerProjection | undefined)[],
): number | false {
  if (projections.length === 0) return false;
  let interval = TIMER_RECHECK_MS;
  for (const projection of projections) {
    if (!projection?.nextChangeAt) continue;
    const untilBoundary = Date.parse(projection.nextChangeAt) - Date.now() + AFTER_BOUNDARY_MS;
    interval = Math.min(interval, Math.max(250, untilBoundary));
  }
  return interval;
}
