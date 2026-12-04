// Property-based tests of how time is counted (spec §15): a timer stretch split into days of the
// company's time zone, and who may run a timer on a task. The one-running-timer rule is tested
// against the server, with generated play/pause sequences, in apps/api/src/routes/time.test.ts.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canTrackTime, localDate, splitAtMidnights, wholeSecondsBetween } from './time.js';

// São Paulo has had no daylight saving time since 2019; before that its clocks jumped at midnight,
// so some days started at 01:00. New York changes at 02:00. Both kinds of day are covered.
const ZONES = ['America/Sao_Paulo', 'America/Manaus', 'America/New_York', 'UTC'] as const;

const FROM = Date.UTC(2015, 0, 1);
const UNTIL = Date.UTC(2030, 0, 1);
const HOUR_MS = 3_600_000;

/** A stretch of up to ten days that starts anywhere between 2015 and 2030. */
const stretch = fc
  .record({
    start: fc.integer({ min: FROM, max: UNTIL }),
    length: fc.integer({ min: 0, max: 10 * 24 * HOUR_MS }),
    timeZone: fc.constantFrom(...ZONES),
  })
  .map(({ start, length, timeZone }) => ({
    startedAt: new Date(start),
    endedAt: new Date(start + length),
    timeZone,
  }));

describe('splitAtMidnights', () => {
  it('covers the stretch exactly: the first piece starts it, each piece starts where the last ended', () => {
    fc.assert(
      fc.property(stretch, ({ startedAt, endedAt, timeZone }) => {
        const pieces = splitAtMidnights(startedAt, endedAt, timeZone);
        expect(pieces[0]!.startedAt).toEqual(startedAt);
        expect(pieces.at(-1)!.endedAt).toEqual(endedAt);
        for (let index = 1; index < pieces.length; index++) {
          expect(pieces[index]!.startedAt).toEqual(pieces[index - 1]!.endedAt);
        }
      }),
    );
  });

  it('never overlaps and never goes backwards', () => {
    fc.assert(
      fc.property(stretch, ({ startedAt, endedAt, timeZone }) => {
        for (const piece of splitAtMidnights(startedAt, endedAt, timeZone)) {
          expect(piece.endedAt.getTime()).toBeGreaterThanOrEqual(piece.startedAt.getTime());
        }
      }),
    );
  });

  it('keeps each piece inside one local day, and gives each day once, in order', () => {
    fc.assert(
      fc.property(stretch, ({ startedAt, endedAt, timeZone }) => {
        const pieces = splitAtMidnights(startedAt, endedAt, timeZone);
        for (const piece of pieces) {
          expect(localDate(piece.startedAt, timeZone)).toBe(piece.workedOn);
          // The last millisecond of the piece is still on its day.
          const lastMoment = new Date(
            Math.max(piece.startedAt.getTime(), piece.endedAt.getTime() - 1),
          );
          expect(localDate(lastMoment, timeZone)).toBe(piece.workedOn);
        }
        const days = pieces.map((piece) => piece.workedOn);
        expect([...days].sort()).toEqual(days);
        expect(new Set(days).size).toBe(days.length);
      }),
    );
  });

  it('adds up to the whole stretch in seconds, whatever the split', () => {
    fc.assert(
      fc.property(stretch, ({ startedAt, endedAt, timeZone }) => {
        const pieces = splitAtMidnights(startedAt, endedAt, timeZone);
        const total = pieces.reduce((sum, piece) => sum + piece.durationSeconds, 0);
        expect(total).toBe(wholeSecondsBetween(startedAt, endedAt));
      }),
    );
  });

  it('splits 23:00 to 01:00 in São Paulo into an hour on each day', () => {
    // 23:00 on 28 Nov in São Paulo (UTC−3) is 02:00 UTC on the 29th.
    const pieces = splitAtMidnights(
      new Date('2026-11-29T02:00:00Z'),
      new Date('2026-11-29T04:00:00Z'),
      'America/Sao_Paulo',
    );
    expect(pieces).toEqual([
      {
        startedAt: new Date('2026-11-29T02:00:00Z'),
        endedAt: new Date('2026-11-29T03:00:00Z'),
        workedOn: '2026-11-28',
        durationSeconds: 3600,
      },
      {
        startedAt: new Date('2026-11-29T03:00:00Z'),
        endedAt: new Date('2026-11-29T04:00:00Z'),
        workedOn: '2026-11-29',
        durationSeconds: 3600,
      },
    ]);
  });

  it('puts a stretch after 21:00 in São Paulo on that day, though UTC is already the next', () => {
    const pieces = splitAtMidnights(
      new Date('2026-11-29T00:30:00Z'),
      new Date('2026-11-29T01:30:00Z'),
      'America/Sao_Paulo',
    );
    expect(pieces.map((piece) => piece.workedOn)).toEqual(['2026-11-28']);
  });

  it('finds the start of a day whose midnight did not exist (São Paulo, 2018 daylight saving)', () => {
    // On 4 Nov 2018 São Paulo's clocks went from 00:00 straight to 01:00 (03:00 UTC).
    const pieces = splitAtMidnights(
      new Date('2018-11-04T02:00:00Z'),
      new Date('2018-11-04T04:00:00Z'),
      'America/Sao_Paulo',
    );
    expect(pieces.map((piece) => [piece.workedOn, piece.durationSeconds])).toEqual([
      ['2018-11-03', 3600],
      ['2018-11-04', 3600],
    ]);
  });

  it('gives one empty piece for a stretch of no time', () => {
    const at = new Date('2026-11-29T12:00:00Z');
    expect(splitAtMidnights(at, at, 'UTC')).toEqual([
      { startedAt: at, endedAt: at, workedOn: '2026-11-29', durationSeconds: 0 },
    ]);
  });

  it('refuses a stretch that ends before it starts', () => {
    expect(() =>
      splitAtMidnights(new Date('2026-11-29T12:00:00Z'), new Date('2026-11-29T11:00:00Z'), 'UTC'),
    ).toThrow();
  });
});

describe('canTrackTime', () => {
  it('lets an assignee track time on their task', () => {
    expect(canTrackTime(['01ANA', '01BIA'], '01BIA')).toBe(true);
  });

  it('lets anyone track time on a task nobody is assigned to', () => {
    expect(canTrackTime([], '01ANA')).toBe(true);
  });

  it('does not let someone track time on a task assigned only to others', () => {
    expect(canTrackTime(['01ANA'], '01BIA')).toBe(false);
  });

  it('compares ids whatever their case', () => {
    expect(canTrackTime(['01ana'], '01ANA')).toBe(true);
  });

  it('never lets a non-person (null viewer) track time', () => {
    expect(canTrackTime([], null)).toBe(false);
  });
});
