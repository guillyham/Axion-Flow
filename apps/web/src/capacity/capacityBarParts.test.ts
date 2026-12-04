// The Equipes capacity bar: allocated against available, free hours as the rest, overload apart.
import type { PersonCapacity } from '@rr/shared';
import { capacityBar } from './capacityBarParts.js';

const week: PersonCapacity = {
  period: 'week',
  sprintNames: [],
  startsOn: '2026-11-30',
  endsOn: '2026-12-06',
  hasWorkSchedule: true,
  capacityMinutes: 40 * 60,
  allocatedMinutes: 12 * 60,
  freeMinutes: 28 * 60,
};

test('12 h allocated of a 40 h week fills 30% and leaves 28 h free', () => {
  expect(capacityBar(week)).toEqual({
    kind: 'balance',
    allocatedMinutes: 720,
    capacityMinutes: 2400,
    freeMinutes: 1680,
    overMinutes: 0,
    withinPercent: 30,
    overPercent: 0,
  });
});

test('46 h allocated of 40 h shows 6 h above, the overload as its own part of the bar', () => {
  const bar = capacityBar({ ...week, allocatedMinutes: 46 * 60, freeMinutes: -6 * 60 });
  expect(bar).toMatchObject({ kind: 'balance', freeMinutes: 0, overMinutes: 360 });
  if (bar.kind !== 'balance') throw new Error('expected a balance');
  expect(bar.withinPercent + bar.overPercent).toBe(100);
  expect(bar.overPercent).toBeCloseTo((6 / 46) * 100);
});

test('a week with no hours at all and nothing allocated is an empty bar', () => {
  expect(
    capacityBar({ ...week, capacityMinutes: 0, allocatedMinutes: 0, freeMinutes: 0 }),
  ).toMatchObject({ kind: 'balance', withinPercent: 0, overPercent: 0 });
});

test('without a saved work schedule the bar still shows the (default) hours', () => {
  expect(capacityBar({ ...week, hasWorkSchedule: false })).toMatchObject({
    kind: 'balance',
    withinPercent: 30,
  });
});

test('no capacity at all (a bot, or an older server) shows nothing', () => {
  expect(capacityBar(null)).toEqual({ kind: 'none' });
});
