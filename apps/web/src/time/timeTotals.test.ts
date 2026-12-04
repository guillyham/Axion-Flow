import type { BoardTimeResponse, TaskTimeResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { cardTime, isMineRunning, taskEstimateSeconds, taskWorkedSeconds } from './timeTotals.js';

const NOW = Date.parse('2026-11-29T12:00:00.000Z');
const TEN_MINUTES_AGO = '2026-11-29T11:50:00.000Z';

const taskTime: TaskTimeResponse = {
  taskNumber: 7,
  workedSeconds: 3600,
  canTrackTime: true,
  people: [
    { userId: 'ANA', userName: 'Ana', workedSeconds: 3600, runningSince: null },
    { userId: 'BIA', userName: 'Bia', workedSeconds: 0, runningSince: TEN_MINUTES_AGO },
  ],
};

describe('taskEstimateSeconds', () => {
  it('turns the task’s estimate into seconds, and keeps none as none', () => {
    expect(taskEstimateSeconds({ estimateMinutes: 90 })).toBe(5400);
    expect(taskEstimateSeconds({ estimateMinutes: null })).toBeNull();
  });
});

describe('taskWorkedSeconds', () => {
  it('adds running timers to the finished time', () => {
    expect(taskWorkedSeconds(taskTime, NOW)).toBe(4200);
  });

  it('is zero while the time is still loading', () => {
    expect(taskWorkedSeconds(undefined, NOW)).toBe(0);
  });
});

describe('isMineRunning', () => {
  it('tells the viewer’s own running timer from someone else’s', () => {
    expect(isMineRunning(taskTime, 'BIA')).toBe(true);
    expect(isMineRunning(taskTime, 'ANA')).toBe(false);
  });
});

describe('cardTime', () => {
  const item: BoardTimeResponse['items'][number] = {
    taskNumber: 7,
    workedSeconds: 3600,
    running: [
      { userId: 'BIA', userName: 'Bia', startedAt: TEN_MINUTES_AGO },
      { userId: 'ANA', userName: 'Ana', startedAt: '2026-11-29T11:59:00.000Z' },
    ],
  };

  it('shows the viewer’s own timer first, its clock at the task’s total', () => {
    expect(cardTime(item, 'ANA', NOW)).toEqual({
      workedSeconds: 3600 + 600 + 60,
      runner: { kind: 'me', name: 'Ana', clockSeconds: 3600 + 600 + 60, isCounting: true },
    });
  });

  it('names someone else’s timer when the viewer’s is not running', () => {
    expect(cardTime(item, 'CAIO', NOW).runner).toEqual({
      kind: 'other',
      name: 'Bia',
      isCounting: true,
      clockSeconds: 3600 + 600 + 60,
    });
  });

  it('gives a card with no time 0 and no timer', () => {
    expect(cardTime(undefined, 'ANA', NOW)).toEqual({ workedSeconds: 0, runner: null });
  });
});
