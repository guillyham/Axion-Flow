import { describe, expect, it } from 'vitest';
import { dayLabel, dayStatus, isoDate, shiftDate, weekDates, weekRange } from './week.js';

describe('weekDates', () => {
  it('is the seven days ending on the given one, oldest first', () => {
    expect(weekDates('2026-11-27')).toEqual([
      '2026-11-21',
      '2026-11-22',
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
    ]);
  });

  it('crosses months and years', () => {
    expect(weekDates('2027-01-02')[0]).toBe('2026-12-27');
  });
});

describe('labels', () => {
  it('names a day as the week does: "21 nov · sáb"', () => {
    expect(dayLabel('2026-11-21')).toBe('21 nov · sáb');
    expect(dayLabel('2026-11-27')).toBe('27 nov · sex');
  });

  it('names the week as its first and last day: "21 a 27 nov"', () => {
    expect(weekRange('2026-11-27')).toBe('21 a 27 nov');
    expect(weekRange('2026-12-03')).toBe('27 nov a 3 dez');
  });
});

describe('dates', () => {
  it('moves a date by whole days', () => {
    expect(shiftDate('2026-11-27', -7)).toBe('2026-11-20');
    expect(shiftDate('2026-11-30', 1)).toBe('2026-12-01');
  });

  it('writes a local date as YYYY-MM-DD', () => {
    expect(isoDate(new Date(2026, 10, 5, 23, 30))).toBe('2026-11-05');
  });
});

describe('dayStatus', () => {
  const goal = 510;

  it('a day off has no goal', () => {
    expect(dayStatus({ worked: 0, expected: 0, goal, isToday: false })).toEqual({ kind: 'off' });
  });

  it('a past day under the goal says what is missing', () => {
    expect(dayStatus({ worked: 390, expected: 510, goal, isToday: false })).toEqual({
      kind: 'under',
      missingMinutes: 120,
    });
  });

  it('today compares against the same configured target as other days', () => {
    expect(dayStatus({ worked: 158, expected: 510, goal, isToday: true })).toEqual({
      kind: 'under',
      missingMinutes: 352,
    });
  });

  it('a day over the goal shows the extra and the percentage (§15: 8h59 of 8h30 → 106%)', () => {
    expect(dayStatus({ worked: 539, expected: 510, goal, isToday: false })).toEqual({
      kind: 'over',
      extraMinutes: 29,
      percent: 106,
    });
  });

  it('a day that met the goal shows 100%', () => {
    expect(dayStatus({ worked: 510, expected: 510, goal, isToday: false })).toEqual({
      kind: 'met',
      percent: 100,
    });
  });

  it('without a known goal there is nothing to compare', () => {
    expect(dayStatus({ worked: 0, expected: null, goal: null, isToday: false })).toEqual({
      kind: 'unknown',
    });
  });
});
