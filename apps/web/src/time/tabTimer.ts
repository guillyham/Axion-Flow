// A task tab's timer dot (tab-dark.html): green while the person's own timer runs on that task.
// One person has one running timer (spec §15), so `GET /me/timer` answers for every tab at once.
// The prototype's orange "paused" dot needs to know which task the person paused last, which the
// API does not say yet; until it does, a tab's timer reads running or stopped.
import type { MyTimerResponse } from '@rr/shared';

export type TimerState = 'running' | 'paused' | 'stopped';

export function tabTimerState(
  myTimer: MyTimerResponse | undefined,
  taskNumber: number,
): TimerState {
  if (myTimer?.running?.taskNumber === taskNumber) return 'running';
  return 'stopped';
}
