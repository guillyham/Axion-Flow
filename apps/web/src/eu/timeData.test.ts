import type { TimeEntryResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { minutesByTask, weekDays } from './timeData.js';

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

describe('minutesByTask', () => {
  it('adds each task’s entries, a removal taking minutes off', () => {
    const entries = [entry('1', '2026-11-29', 7, 3600), entry('2', '2026-11-29', 7, -900)];
    expect(minutesByTask(entries)).toEqual(new Map([[7, 45]]));
  });
});
