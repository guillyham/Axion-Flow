// The daily history's running day (Ajustar tempo): the answer counts each running timer up to the
// moment it was given (`runningTime.asOf`), and this adds what the timer counted since then to the
// day it counts on, so the day moves on screen without asking the server again. The history is
// asked for again only at the snapshot's next boundary (queries.ts `taskDailyTimeQuery`).
import type { TaskDailyTimeResponse } from '@rr/shared';
import { countedSinceSnapshot } from '../time/runningTime.js';

type TimeDay = TaskDailyTimeResponse['items'][number];
type PersonTime = TaskDailyTimeResponse['people'][number];
type RunningTimer = TaskDailyTimeResponse['running'][number];

/** The history's days as they stand at `nowMs`, running timers included. */
export function withRunningDays<Day extends TimeDay>(
  history: { items: readonly Day[]; running: readonly RunningTimer[] },
  nowMs: number,
): Day[] {
  const countedSince = new Map<string, number>();
  for (const timer of history.running) {
    const seconds = countedSinceSnapshot(timer.runningTime, nowMs);
    countedSince.set(timer.workedOn, (countedSince.get(timer.workedOn) ?? 0) + seconds);
  }
  return history.items.map((day) => {
    const seconds = countedSince.get(day.workedOn) ?? 0;
    if (seconds === 0) return day;
    return {
      ...day,
      timerSeconds: day.timerSeconds + seconds,
      totalSeconds: day.totalSeconds + seconds,
    };
  });
}

/** Each person's days as they stand at `nowMs`, their own running timer included. */
export function withRunningPeople(
  history: Pick<TaskDailyTimeResponse, 'people' | 'running'>,
  nowMs: number,
): PersonTime[] {
  return history.people.map((person) => {
    const running = history.running.filter((timer) => timer.userId === person.userId);
    return { ...person, items: withRunningDays({ items: person.items, running }, nowMs) };
  });
}
