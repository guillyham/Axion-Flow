// Dates on the project pages, written the Brazilian way.
import { formatDay, formatMoment, formatMomentDay } from './listDates.js';

test('a day is written as it comes, with no time zone to move it', () => {
  expect(formatDay('2026-10-19')).toBe('19/10/2026');
});

test('a moment is written with its day and time', () => {
  const moment = new Date(2026, 10, 18, 9, 56).toISOString();

  expect(formatMoment(moment)).toBe('18/11/2026 09:56');
  expect(formatMomentDay(moment)).toBe('18/11/2026');
});
