import type { TaskLogEntryResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { timeAdjustments } from './adjustments.js';

function logEntry(id: string, at: string, type: string, after: object): TaskLogEntryResponse {
  return { id, at, type, actor: { id: 'ANA', name: 'Ana' }, data: { after } };
}

describe('timeAdjustments', () => {
  it('keeps the worked day separately from when the adjustment was recorded', () => {
    expect(
      timeAdjustments([
        logEntry('1', '2026-11-30T12:00:00Z', 'time_entry.added', {
          source: 'manual',
          durationSeconds: -3600,
          workedOn: '2026-11-29',
        }),
      ])[0],
    ).toMatchObject({ workedOn: '2026-11-29', minutes: -60 });
  });
  it('lists the time added or taken off by hand, newest first, in minutes', () => {
    const log = [
      logEntry('1', '2026-11-29T10:00:00.000Z', 'time_entry.added', {
        source: 'manual',
        durationSeconds: 1800,
      }),
      logEntry('2', '2026-11-29T11:00:00.000Z', 'time_entry.added', {
        source: 'manual',
        durationSeconds: -900,
      }),
    ];
    expect(timeAdjustments(log)).toEqual([
      { id: '2', at: '2026-11-29T11:00:00.000Z', actorName: 'Ana', minutes: -15 },
      { id: '1', at: '2026-11-29T10:00:00.000Z', actorName: 'Ana', minutes: 30 },
    ]);
  });

  it('leaves out timers, imported time and everything else in the log', () => {
    const log = [
      logEntry('1', '2026-11-29T10:00:00.000Z', 'time_entry.started', {}),
      logEntry('2', '2026-11-29T10:00:00.000Z', 'time_entry.added', {
        source: 'imported',
        durationSeconds: 3600,
      }),
      logEntry('3', '2026-11-29T10:00:00.000Z', 'task.updated', {}),
    ];
    expect(timeAdjustments(log)).toEqual([]);
  });
});
