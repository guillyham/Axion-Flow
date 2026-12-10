// The Equipes capacity bar: allocated against available, free hours as the rest, overload apart.
import type { PersonCapacity } from '@rr/shared';
import { capacityBar, timeOffDisplay } from './capacityBarParts.js';

const week: PersonCapacity = {
  period: 'week',
  sprintNames: [],
  startsOn: '2026-11-30',
  endsOn: '2026-12-06',
  hasWorkSchedule: true,
  capacityMinutes: 40 * 60,
  allocatedMinutes: 12 * 60,
  freeMinutes: 28 * 60,
  timeOff: [],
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
    timeOff: [],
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

// Owner, 2026-12-09: someone away for the whole period counts 0 h of 0 h, not the tasks still
// allocated to them against no hours (the text then says only "Férias 30/11 até 06/12").
test('time off for the whole period reads 0 h of 0 h on an empty bar, whatever is allocated', () => {
  const away = { startsOn: '2026-11-28', endsOn: '2026-12-08' };
  const bar = capacityBar({
    ...week,
    capacityMinutes: 0,
    allocatedMinutes: 12 * 60,
    freeMinutes: -12 * 60,
    timeOff: [away],
  });
  expect(bar).toEqual({
    kind: 'balance',
    allocatedMinutes: 0,
    capacityMinutes: 0,
    freeMinutes: 0,
    overMinutes: 0,
    withinPercent: 0,
    overPercent: 0,
    timeOff: [away],
  });
});

test('time off for part of the period keeps the hours left, and comes with the bar', () => {
  const away = { startsOn: '2026-12-02', endsOn: '2026-12-04' };
  const bar = capacityBar({
    ...week,
    capacityMinutes: 16 * 60,
    allocatedMinutes: 12 * 60,
    freeMinutes: 4 * 60,
    timeOff: [away],
  });
  expect(bar).toMatchObject({
    kind: 'balance',
    allocatedMinutes: 720,
    capacityMinutes: 960,
    withinPercent: 75,
    timeOff: [away],
  });
});

// Time off in the text (owner, 2026-12-10): its dates once it has begun; a "!" holding them in the
// month it starts in; nothing before that month.
describe('how the time off in the period shows', () => {
  const january = [{ startsOn: '2027-01-04', endsOn: '2027-01-15' }];

  test('from its first day on, the dates are written out', () => {
    expect(timeOffDisplay(january, '2027-01-04')).toBe('dates');
    expect(timeOffDisplay(january, '2027-01-20')).toBe('dates');
  });

  test('earlier in the month it starts in, a "!"', () => {
    expect(timeOffDisplay(january, '2027-01-01')).toBe('marker');
  });

  test('in an earlier month, nothing', () => {
    expect(timeOffDisplay(january, '2026-12-31')).toBe('none');
  });

  test('several periods: any begun writes them out; else any starting this month marks them', () => {
    const two = [{ startsOn: '2026-12-21', endsOn: '2026-12-22' }, ...january];
    expect(timeOffDisplay(two, '2026-12-21')).toBe('dates');
    expect(timeOffDisplay(two, '2026-12-10')).toBe('marker');
    expect(timeOffDisplay(two, '2026-11-30')).toBe('none');
  });

  test('no time off, nothing', () => {
    expect(timeOffDisplay([], '2026-12-10')).toBe('none');
  });
});
