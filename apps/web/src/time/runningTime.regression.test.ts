// Live clocks must not recreate out-of-shift wall time after the server has excluded it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TimerProjection, TaskTimeResponse, BoardTimeResponse } from '@rr/shared';
import {
  runningSeconds,
  timerIsCounting,
  timerRefetchInterval,
  TIMER_RECHECK_MS,
} from './runningTime.js';
import { cardTime, taskWorkedSeconds } from './timeTotals.js';

const started = '2026-12-02T10:54:00Z';
const waiting: TimerProjection = {
  seconds: 0,
  asOf: '2026-12-02T10:59:00Z',
  countingUntil: null,
  nextChangeAt: '2026-12-02T11:00:00Z',
};
afterEach(() => vi.useRealTimers());

describe('scheduled live timer projections', () => {
  it('freezes outside the shift instead of adding activation elapsed time', () => {
    expect(runningSeconds(started, waiting, Date.parse('2026-12-02T10:59:59Z'))).toBe(0);
    expect(timerIsCounting(waiting)).toBe(false);
  });
  it('ticks inside the current working window and freezes at lunch without a server round trip', () => {
    const active = {
      ...waiting,
      seconds: 120,
      asOf: '2026-12-02T11:02:00Z',
      countingUntil: '2026-12-02T15:00:00Z',
    };
    expect(runningSeconds(started, active, Date.parse('2026-12-02T11:02:05Z'))).toBe(125);
    expect(runningSeconds(started, active, Date.parse('2026-12-02T15:30:00Z'))).toBe(4 * 3600);
    expect(timerIsCounting(active, Date.parse('2026-12-02T15:00:00Z'))).toBe(false);
  });
  it('uses the same counted snapshot on task totals and board cards', () => {
    const now = Date.parse('2026-12-02T10:59:59Z');
    const task: TaskTimeResponse = {
      taskNumber: 1,
      workedSeconds: 90,
      canTrackTime: true,
      people: [
        {
          userId: 'A',
          userName: 'Ana',
          workedSeconds: 90,
          runningSince: started,
          runningTime: waiting,
        },
      ],
    };
    const card: BoardTimeResponse['items'][number] = {
      taskNumber: 1,
      workedSeconds: 90,
      running: [{ userId: 'A', userName: 'Ana', startedAt: started, runningTime: waiting }],
    };
    expect(taskWorkedSeconds(task, now)).toBe(90);
    expect(cardTime(card, 'A', now)).toMatchObject({
      workedSeconds: 90,
      runner: { clockSeconds: 90, isCounting: false },
    });
  });
  it('refreshes at the next boundary and avoids polling stopped timers', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T10:59:59Z'));
    expect(timerRefetchInterval([waiting])).toBe(1050);
    expect(timerRefetchInterval([])).toBe(false);
    expect(timerRefetchInterval([{ ...waiting, nextChangeAt: null }])).toBe(TIMER_RECHECK_MS);
  });
  // Regression: every board with a running timer was asked for again every 30 seconds, on the
  // board and once per board in Eu, though the snapshot ticks by itself until its boundary and
  // live events bring every play, pause and adjustment.
  it('a timer counting until a boundary hours away is not asked for again every 30 seconds', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T11:02:00Z'));
    const countingUntilLunch: TimerProjection = {
      seconds: 120,
      asOf: '2026-12-02T11:02:00Z',
      countingUntil: '2026-12-02T15:00:00Z',
      nextChangeAt: '2026-12-02T15:00:00Z',
    };
    expect(timerRefetchInterval([countingUntilLunch])).toBe(TIMER_RECHECK_MS);
    expect(TIMER_RECHECK_MS).toBeGreaterThanOrEqual(30 * 60_000);
    vi.setSystemTime(new Date('2026-12-02T14:59:00Z'));
    expect(timerRefetchInterval([countingUntilLunch])).toBe(60_050);
  });
  it('a timer with no schedule (ticking by the clock) is not polled for its seconds', () => {
    expect(timerRefetchInterval([undefined])).toBe(TIMER_RECHECK_MS);
  });
});
