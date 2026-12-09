import { describe, expect, it } from 'vitest';
import { shortDate, shortDateWithWeekday } from './dateText.js';

describe('shortDate', () => {
  it('writes a moment as dd/mm/aa, so a day of another year is never mistaken for this one', () => {
    expect(shortDate(new Date(2025, 4, 23, 12).toISOString())).toBe('23/05/25');
    expect(shortDate(new Date(2026, 0, 2, 9).toISOString())).toBe('02/01/26');
  });
});

describe('shortDateWithWeekday', () => {
  it('adds the short weekday without the dot pt-BR puts after it', () => {
    expect(shortDateWithWeekday(new Date(2025, 4, 30, 12).toISOString())).toBe('30/05/25, sex');
    expect(shortDateWithWeekday(new Date(2026, 10, 28, 12).toISOString())).toBe('28/11/26, sáb');
  });
});
