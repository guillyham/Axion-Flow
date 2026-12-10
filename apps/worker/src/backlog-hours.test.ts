// When the search backlog may run: a nightly window in the company's time zone, every day.
import { expect, test } from 'vitest';
import { isBacklogTime, parseBacklogHours } from './backlog-hours.js';

const saoPaulo = 'America/Sao_Paulo';
const night = parseBacklogHours('00:10-07:00');
/** A São Paulo wall-clock time (UTC-3 all year) as an instant. */
const inSaoPaulo = (localDateTime: string) => new Date(`${localDateTime}-03:00`);

test('the backlog runs only inside the nightly window', () => {
  // 2026-12-10 is a Thursday.
  expect(isBacklogTime(inSaoPaulo('2026-12-10T00:09:00'), night, saoPaulo)).toBe(false);
  expect(isBacklogTime(inSaoPaulo('2026-12-10T00:10:00'), night, saoPaulo)).toBe(true);
  expect(isBacklogTime(inSaoPaulo('2026-12-10T06:59:00'), night, saoPaulo)).toBe(true);
  expect(isBacklogTime(inSaoPaulo('2026-12-10T07:00:00'), night, saoPaulo)).toBe(false);
  expect(isBacklogTime(inSaoPaulo('2026-12-10T10:00:00'), night, saoPaulo)).toBe(false);
  expect(isBacklogTime(inSaoPaulo('2026-12-10T23:30:00'), night, saoPaulo)).toBe(false);
});

test('the window holds on weekends too', () => {
  // 2026-12-12 and 13 are a Saturday and a Sunday.
  expect(isBacklogTime(inSaoPaulo('2026-12-12T11:00:00'), night, saoPaulo)).toBe(false);
  expect(isBacklogTime(inSaoPaulo('2026-12-13T03:00:00'), night, saoPaulo)).toBe(true);
});

test('the hours are read in the company time zone, not the server clock', () => {
  // 04:00 UTC is 01:00 in São Paulo; 13:00 UTC is 10:00 there.
  expect(isBacklogTime(new Date('2026-12-10T04:00:00Z'), night, saoPaulo)).toBe(true);
  expect(isBacklogTime(new Date('2026-12-10T13:00:00Z'), night, saoPaulo)).toBe(false);
});

test('a window that crosses midnight works too', () => {
  const evenings = parseBacklogHours('18:00-07:00');
  expect(isBacklogTime(inSaoPaulo('2026-12-10T23:30:00'), evenings, saoPaulo)).toBe(true);
  expect(isBacklogTime(inSaoPaulo('2026-12-11T06:59:00'), evenings, saoPaulo)).toBe(true);
  expect(isBacklogTime(inSaoPaulo('2026-12-11T07:00:00'), evenings, saoPaulo)).toBe(false);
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
