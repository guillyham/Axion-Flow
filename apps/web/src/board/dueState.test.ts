import { describe, expect, test } from 'vitest';
import { daysLate } from './dueState.js';

const now = new Date(2026, 10, 28, 15, 0);

describe('daysLate: the card date chip turns red when the due day has passed', () => {
  test('a due date later today or in the future is not late', () => {
    expect(daysLate(new Date(2026, 10, 28, 9, 0).toISOString(), now)).toBe(0);
    expect(daysLate(new Date(2026, 11, 1).toISOString(), now)).toBe(0);
  });

  test('counts the calendar days since the due day', () => {
    expect(daysLate(new Date(2026, 10, 27, 23, 0).toISOString(), now)).toBe(1);
    expect(daysLate(new Date(2026, 10, 26, 8, 0).toISOString(), now)).toBe(2);
  });
});
