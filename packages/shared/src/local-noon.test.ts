// A due date set by an automation reads like one picked in the date field: local noon of the day.
import { localNoonAfterDays } from './local-noon.js';

test('the same day at noon in the company time zone, when no days are added', () => {
  const at = new Date('2026-12-03T22:30:00.000Z'); // 19:30 in São Paulo (UTC-3)
  expect(localNoonAfterDays(at, 0, 'America/Sao_Paulo').toISOString()).toBe(
    '2026-12-03T15:00:00.000Z',
  );
});

test('days are counted from the local day, not the UTC one', () => {
  const at = new Date('2026-12-04T01:30:00.000Z'); // still 3 December, 22:30, in São Paulo
  expect(localNoonAfterDays(at, 2, 'America/Sao_Paulo').toISOString()).toBe(
    '2026-12-05T15:00:00.000Z',
  );
});

test('crossing a month and a daylight-saving change keeps local noon', () => {
  const at = new Date('2026-03-27T12:00:00.000Z');
  expect(localNoonAfterDays(at, 5, 'Europe/Lisbon').toISOString()).toBe('2026-04-01T11:00:00.000Z');
});
