// Regression: the board's ⚠ always said 0 (pending/top-bar.ts answered no alerts for any board).
import { describe, expect, test } from 'vitest';
import { alertTotal, countAcrossColumns, lateFilters, URGENT_FILTERS } from './boardAlerts.js';

describe('the board alerts', () => {
  test('adds the alerts of every reason into the total', () => {
    expect(alertTotal({ urgent: 3, late: 2, blocked: 1 })).toBe(6);
  });

  test('a reason counts its tasks across every column, none while they load', () => {
    const counts = new Map([
      ['backlog', 2],
      ['working', 3],
    ]);
    expect(countAcrossColumns(counts)).toBe(5);
    expect(countAcrossColumns(undefined)).toBe(0);
  });

  test('urgent asks for the urgent tasks of the open columns', () => {
    expect(URGENT_FILTERS).toEqual({ stageKind: 'open', urgent: 'true' });
  });

  test('late asks for the open tasks due before today, as the red date chip counts them', () => {
    const now = new Date(2026, 10, 28, 15, 30);
    const startOfToday = new Date(2026, 10, 28).toISOString();
    expect(lateFilters(now)).toEqual({ stageKind: 'open', due: `..${startOfToday}` });
  });
});
