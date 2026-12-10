// localDay answers what localDate answers, around midnights and clock changes too: São Paulo
// changed its clocks at midnight until 2019, Lord Howe by half an hour, Kathmandu and Chatham sit
// at odd quarter hours, and Monrovia was 44.5 minutes off UTC until 1972.
import { localDate } from '@rr/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { localDay } from './local-day.js';

const ZONES = [
  'America/Sao_Paulo',
  'America/Manaus',
  'Australia/Lord_Howe',
  'Asia/Kathmandu',
  'Pacific/Chatham',
  'Africa/Monrovia',
  'America/Santiago',
  'UTC',
];

const MINUTE_MS = 60_000;

describe('localDay', () => {
  it('gives the same day as localDate at any moment from 1970 to 2040', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ZONES),
        fc.integer({ min: 0, max: Date.UTC(2040, 0, 1) }),
        (zone, ms) => {
          const at = new Date(ms);
          expect(localDay(at, zone)).toBe(localDate(at, zone));
        },
      ),
      { numRuns: 20_000 },
    );
  });

  it('gives the same day minute by minute across clock changes and midnights', () => {
    // Days with clock changes: São Paulo's at midnight (2018-11-04, 2019-02-17), Lord Howe's half
    // hour (2024-04-07, 2024-10-06), Santiago's (2024-04-07), and Monrovia's last odd offset.
    const days = [
      ['America/Sao_Paulo', '2018-11-03T20:00:00Z'],
      ['America/Sao_Paulo', '2019-02-16T20:00:00Z'],
      ['Australia/Lord_Howe', '2024-04-06T10:00:00Z'],
      ['Australia/Lord_Howe', '2024-10-05T10:00:00Z'],
      ['America/Santiago', '2024-04-06T20:00:00Z'],
      ['Africa/Monrovia', '1972-01-06T20:00:00Z'],
    ] as const;
    for (const [zone, from] of days) {
      const start = Date.parse(from);
      for (let minute = 0; minute < 12 * 60; minute += 1) {
        for (const second of [0, 59_999]) {
          const at = new Date(start + minute * MINUTE_MS + second);
          expect(localDay(at, zone), `${zone} ${at.toISOString()}`).toBe(localDate(at, zone));
        }
      }
    }
  });
});
