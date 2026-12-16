// Regression: Ajustar tempo asked for the task's whole daily history every 5 seconds while a timer
// ran, only so the running day's figures moved. The answer now carries each running timer's counted
// snapshot: the day ticks here, and the history is asked for again only at the snapshot's next
// boundary (lunch, the end of the shift), like every other running clock.
import type { TaskDailyTimeResponse, TimerProjection } from '@rr/shared';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { taskDailyTimeQuery } from '../queries.js';
import { TIMER_RECHECK_MS } from '../time/runningTime.js';
import { withRunningDays, withRunningPeople } from './dailyTimeRunning.js';

const countingUntilLunch: TimerProjection = {
  seconds: 600,
  asOf: '2026-12-02T13:10:00.000Z',
  countingUntil: '2026-12-02T15:00:00.000Z',
  nextChangeAt: '2026-12-02T15:00:00.000Z',
};

function day(workedOn: string, timerSeconds: number, manualSeconds = 0) {
  return {
    workedOn,
    timerSeconds,
    manualSeconds,
    importedSeconds: 0,
    totalSeconds: timerSeconds + manualSeconds,
  };
}

const history: TaskDailyTimeResponse = {
  taskNumber: 7,
  hasRunningTimer: true,
  items: [day('2026-12-02', 600, 120), day('2026-12-01', 3600)],
  people: [],
  running: [{ userId: 'ana', workedOn: '2026-12-02', runningTime: countingUntilLunch }],
};

afterEach(() => {
  vi.useRealTimers();
});

describe('the running day in the daily history', () => {
  it('adds what the running timer counted since the answer to its day, and nothing to the others', () => {
    const shown = withRunningDays(history, Date.parse('2026-12-02T13:10:30.000Z'));

    expect(shown[0]).toEqual(day('2026-12-02', 630, 120));
    expect(shown[1]).toEqual(day('2026-12-01', 3600));
  });

  it('stops at the end of the working window, as the server counts', () => {
    const shown = withRunningDays(history, Date.parse('2026-12-02T16:00:00.000Z'));

    expect(shown[0]!.timerSeconds).toBe(600 + (15 * 60 - 13 * 60 - 10) * 60);
  });

  // Bug 2026-12-16, task 64319: the dialog's total after the adjustment stood still at the moment
  // it opened, under a task total that kept moving.
  it('moves only the day of the person whose timer runs', () => {
    const people = ['ana', 'bruno'].map((userId) => ({
      userId,
      userName: userId,
      items: [{ ...day('2026-12-02', 600), recordedSeconds: 0 }],
    }));

    const shown = withRunningPeople({ ...history, people }, Date.parse('2026-12-02T13:10:30.000Z'));

    expect(shown.map((person) => person.items[0]!.totalSeconds)).toEqual([630, 600]);
  });

  it('with no timer running, shows the days as they came', () => {
    const stopped = { ...history, hasRunningTimer: false, running: [] };

    expect(withRunningDays(stopped, Date.parse('2026-12-02T16:00:00.000Z'))).toEqual(stopped.items);
  });
});

describe('asking for the daily history again', () => {
  function intervalWith(data: TaskDailyTimeResponse) {
    const queryClient = new QueryClient();
    const options = taskDailyTimeQuery(7);
    queryClient.setQueryData(options.queryKey, data);
    const query = queryClient.getQueryCache().find({ queryKey: options.queryKey })!;
    const refetchInterval = options.refetchInterval as (query: unknown) => number | false;
    return refetchInterval(query);
  }

  it('while a timer runs, at its next boundary, not every 5 seconds', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T13:10:00.000Z'));

    expect(intervalWith(history)).toBe(TIMER_RECHECK_MS);
  });

  it('with no timer running, never', () => {
    expect(intervalWith({ ...history, hasRunningTimer: false, running: [] })).toBe(false);
  });
});
