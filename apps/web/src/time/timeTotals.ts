// How the screens add up time from what the API sends (spec §15): finished time as a number of
// seconds, running timers as a counted server snapshot with a bounded working window. Screens
// tick locally inside that window, keeping out-of-shift activation time out of their totals.
import type { BoardTimeResponse, TaskResponse, TaskTimeResponse } from '@rr/shared';
import { runningSeconds, timerIsCounting } from './runningTime.js';

type BoardTaskTime = BoardTimeResponse['items'][number];

/** The task's estimate in seconds; null: none (an ongoing task never has one). */
export function taskEstimateSeconds(task: Pick<TaskResponse, 'estimateMinutes'>): number | null {
  if (task.estimateMinutes === null) return null;
  return task.estimateMinutes * 60;
}

/** Everyone's time on a task, running timers up to now. */
export function taskWorkedSeconds(time: TaskTimeResponse | undefined, nowMs: number): number {
  if (!time) return 0;
  let seconds = time.workedSeconds;
  for (const person of time.people) {
    if (person.runningSince !== null)
      seconds += runningSeconds(person.runningSince, person.runningTime, nowMs);
  }
  return seconds;
}

/** Whether the viewer's own timer runs on the task. */
export function isMineRunning(
  time: TaskTimeResponse | undefined,
  viewerId: string | null,
): boolean {
  if (!time || viewerId === null) return false;
  return time.people.some((person) => person.userId === viewerId && person.runningSince !== null);
}

/**
 * Who has a timer running on a card, as the card shows it: the viewer first, else the first other.
 * `clockSeconds`: the running clock, the task's total so far (everyone's time, running timers
 * included), the same figure the card shows as "0h03 de 12h" when paused; so play carries on
 * from it instead of starting at 0:00:00.
 */
export type CardRunner = {
  kind: 'me' | 'other';
  name: string;
  clockSeconds: number;
  isCounting: boolean;
};

/** A card's time: worked so far (running timers included) and whose timer runs. */
export function cardTime(
  time: BoardTaskTime | undefined,
  viewerId: string | null,
  nowMs: number,
): { workedSeconds: number; runner: CardRunner | null } {
  if (!time) return { workedSeconds: 0, runner: null };
  let workedSeconds = time.workedSeconds;
  for (const timer of time.running)
    workedSeconds += runningSeconds(timer.startedAt, timer.runningTime, nowMs);

  const mine = time.running.find((timer) => timer.userId === viewerId);
  const shown = mine ?? time.running[0];
  if (!shown) return { workedSeconds, runner: null };
  return {
    workedSeconds,
    runner: {
      kind: mine ? 'me' : 'other',
      name: shown.userName,
      clockSeconds: workedSeconds,
      isCounting: timerIsCounting(shown.runningTime, nowMs),
    },
  };
}
