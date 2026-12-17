import type { TimeEntryResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { countedUpTo, minutesByTask, weekDays } from './timeData.js';

function entry(id: string, workedOn: string, taskNumber: number, durationSeconds: number) {
  const response: TimeEntryResponse = {
    id,
    taskNumber,
    taskTitle: `Tarefa ${taskNumber}`,
    userId: 'ANA',
    userName: 'Ana',
    source: 'manual',
    startedAt: null,
    endedAt: null,
    workedOn,
    durationSeconds,
    note: null,
    stageId: null,
    createdAt: '2026-11-29T12:00:00.000Z',
  };
  return response;
}

describe('weekDays', () => {
  it('groups the entries by their day, and leaves out days with none', () => {
    const entries = [
      entry('1', '2026-11-27', 7, 3600),
      entry('2', '2026-11-27', 8, 1800),
      entry('3', '2026-11-29', 7, -600),
    ];
    const days = weekDays(['2026-11-27', '2026-11-28', '2026-11-29'], entries);
    expect(days.map((day) => [day.date, day.workedMinutes, day.entries.length])).toEqual([
      ['2026-11-27', 90, 2],
      ['2026-11-29', -10, 1],
    ]);
  });
});

// Bug 2026-12-17: the day's total stood still from one shift boundary to the next.
describe('countedUpTo', () => {
  const running: TimeEntryResponse = {
    ...entry('2', '2026-12-17', 7, 600),
    source: 'timer',
    startedAt: '2026-12-17T03:00:00.000Z',
    runningTime: {
      seconds: 600,
      asOf: '2026-12-17T11:10:00.000Z',
      countingUntil: '2026-12-17T15:00:00.000Z',
      nextChangeAt: '2026-12-17T15:00:00.000Z',
    },
  };
  const minutesAt = (instant: string) =>
    minutesByTask(countedUpTo([entry('1', '2026-12-17', 7, 1800), running], Date.parse(instant)));

  it('the running timer goes on counting after the answer, the finished time does not', () => {
    expect(minutesAt('2026-12-17T11:10:00.000Z')).toEqual(new Map([[7, 40]]));
    expect(minutesAt('2026-12-17T12:10:00.000Z')).toEqual(new Map([[7, 100]]));
  });

  it('stops at the end of the working window', () => {
    expect(minutesAt('2026-12-17T15:30:00.000Z')).toEqual(new Map([[7, 40 + 230]]));
  });
});

describe('minutesByTask', () => {
  it('adds each task’s entries, a removal taking minutes off', () => {
    const entries = [entry('1', '2026-11-29', 7, 3600), entry('2', '2026-11-29', 7, -900)];
    expect(minutesByTask(entries)).toEqual(new Map([[7, 45]]));
  });
});
