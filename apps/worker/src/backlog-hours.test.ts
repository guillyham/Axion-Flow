// When the search backlog may run: evenings, nights and weekends in the company's time zone.
import { expect, test } from 'vitest';
import { isBacklogTime, parseBacklogHours } from './backlog-hours.js';

const saoPaulo = 'America/Sao_Paulo';
const evenings = parseBacklogHours('18:00-07:00');
/** A São Paulo wall-clock time (UTC-3 all year) as an instant. */
const inSaoPaulo = (localDateTime: string) => new Date(`${localDateTime}-03:00`);

test('on a weekday the backlog waits during working hours and runs in the evening and night', () => {
  // 2026-12-10 is a Thursday.
  expect(isBacklogTime(inSaoPaulo('2026-12-10T10:00:00'), evenings, saoPaulo)).toBe(false);
  expect(isBacklogTime(inSaoPaulo('2026-12-10T17:59:00'), evenings, saoPaulo)).toBe(false);
  expect(isBacklogTime(inSaoPaulo('2026-12-10T18:00:00'), evenings, saoPaulo)).toBe(true);
  expect(isBacklogTime(inSaoPaulo('2026-12-10T23:30:00'), evenings, saoPaulo)).toBe(true);
  expect(isBacklogTime(inSaoPaulo('2026-12-11T06:59:00'), evenings, saoPaulo)).toBe(true);
  expect(isBacklogTime(inSaoPaulo('2026-12-11T07:00:00'), evenings, saoPaulo)).toBe(false);
});

test('the hours are read in the company time zone, not the server clock', () => {
  // 21:30 UTC is 18:30 in São Paulo; 13:00 UTC is 10:00 there.
  expect(isBacklogTime(new Date('2026-12-10T21:30:00Z'), evenings, saoPaulo)).toBe(true);
  expect(isBacklogTime(new Date('2026-12-10T13:00:00Z'), evenings, saoPaulo)).toBe(false);
});

test('the backlog runs all day on Saturdays and Sundays', () => {
  expect(isBacklogTime(inSaoPaulo('2026-12-12T11:00:00'), evenings, saoPaulo)).toBe(true);
  expect(isBacklogTime(inSaoPaulo('2026-12-13T15:00:00'), evenings, saoPaulo)).toBe(true);
});

test('a window within one day works too', () => {
  const lunch = parseBacklogHours('12:00-13:30');
  expect(isBacklogTime(inSaoPaulo('2026-12-10T12:45:00'), lunch, saoPaulo)).toBe(true);
  expect(isBacklogTime(inSaoPaulo('2026-12-10T13:30:00'), lunch, saoPaulo)).toBe(false);
});

test('"always", or no setting, lets the backlog run at any time', () => {
  for (const setting of ['always', undefined, '']) {
    const hours = parseBacklogHours(setting);
    expect(isBacklogTime(inSaoPaulo('2026-12-10T10:00:00'), hours, saoPaulo)).toBe(true);
  }
});

test('a setting that is not a time window stops the worker with a clear message', () => {
  for (const setting of ['18h-7h', '25:00-07:00', '18:00', '18:00-18:00']) {
    expect(() => parseBacklogHours(setting)).toThrow(/RR_SEARCH_BACKLOG_HOURS/);
  }
});
