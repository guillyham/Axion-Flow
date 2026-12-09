import { describe, expect, it } from 'vitest';
import {
  dateInputValue,
  dayChip,
  isoFromDateInput,
  isoFromDay,
  localDay,
  monthGrid,
  shiftMonth,
} from './dates.js';

describe('dayChip', () => {
  it('writes a stored date as dd/mm/aa and the short weekday, so the year is never missing', () => {
    expect(dayChip(new Date(2026, 10, 30, 12).toISOString())).toBe('30/11/26, seg');
    expect(dayChip(new Date(2025, 4, 31, 12).toISOString())).toBe('31/05/25, sáb');
  });
});

describe('isoFromDay', () => {
  it('stores a picked day at local noon, so it stays the same day in every Brazilian zone', () => {
    expect(isoFromDay({ year: 2026, month: 11, day: 1 })).toBe(
      new Date(2026, 11, 1, 12).toISOString(),
    );
  });

  it('reads back as the same local day', () => {
    expect(localDay(isoFromDay({ year: 2027, month: 1, day: 28 }))).toEqual({
      year: 2027,
      month: 1,
      day: 28,
    });
  });
});

describe('monthGrid', () => {
  it('lays a month out in weeks from Sunday, with blanks before the first day', () => {
    // November 2026 starts on a Sunday and has 30 days.
    const weeks = monthGrid({ year: 2026, month: 10 });
    expect(weeks[0]).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(weeks.at(-1)).toEqual([29, 30, null, null, null, null, null]);
  });

  it('pads the first week when the month starts mid-week', () => {
    // December 2026 starts on a Tuesday.
    expect(monthGrid({ year: 2026, month: 11 })[0]).toEqual([null, null, 1, 2, 3, 4, 5]);
  });
});

describe('shiftMonth', () => {
  it('moves across the turn of the year both ways', () => {
    expect(shiftMonth({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 });
    expect(shiftMonth({ year: 2027, month: 0 }, -1)).toEqual({ year: 2026, month: 11 });
  });
});

describe('date fields (the bulk dialog)', () => {
  it('shows a stored moment as its local day, and nothing for none', () => {
    expect(dateInputValue(isoFromDay({ year: 2026, month: 11, day: 4 }))).toBe('2026-12-04');
    expect(dateInputValue(null)).toBe('');
  });

  it('stores a picked day at local noon, and null for an empty or impossible day', () => {
    expect(isoFromDateInput('2026-12-04')).toBe(isoFromDay({ year: 2026, month: 11, day: 4 }));
    expect(isoFromDateInput('')).toBeNull();
    expect(isoFromDateInput('2026-02-30')).toBeNull();
  });
});
