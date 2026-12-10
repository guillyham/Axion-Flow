// Tempo must compare against the saved weekday schedule, including days with no recorded time.
import { defaultWorkSchedule } from '@rr/shared';
import { weekDays } from './timeData.js';
import { dayBarHeights, dayStatus } from './week.js';

const schedule = defaultWorkSchedule().map((day) => ({
  ...day,
  workMinutes: day.workMinutes ? 510 : 0,
}));
const dates = [
  '2026-11-26',
  '2026-11-27',
  '2026-11-28',
  '2026-11-29',
  '2026-11-30',
  '2026-12-01',
  '2026-12-02',
];

test('shared and individual holidays remove daily targets without removing recorded work', () => {
  const days = weekDays(
    dates,
    [],
    [],
    schedule,
    [],
    [
      { holidayOn: '2020-12-01', isAnnual: true },
      { holidayOn: '2026-12-02', isAnnual: false },
    ],
  );
  expect(days.map((day) => day.expectedMinutes)).toEqual([510, 510, 0, 0, 510, 0, 0]);
});

test('saved 8h30 weekdays supply every daily target and the 42h30 weekly target, even without entries', () => {
  const days = weekDays(dates, [], [], schedule);
  expect(days.map((day) => day.expectedMinutes)).toEqual([510, 510, 0, 0, 510, 510, 510]);
  expect(days.reduce((sum, day) => sum + (day.expectedMinutes ?? 0), 0)).toBe(2550);
  expect(days.every((day) => day.workedMinutes === 0)).toBe(true);
});

test('each weekday uses its own configured duration and approved time off has a zero target', () => {
  const varied = schedule.map((day) =>
    day.weekday === 'friday' ? { ...day, workMinutes: 360 } : day,
  );
  const days = weekDays(dates, [], [], varied, [
    { id: 'off', startsOn: '2026-12-01', endsOn: '2026-12-02', note: null },
  ]);
  expect(days.map((day) => day.expectedMinutes)).toEqual([510, 360, 0, 0, 510, 0, 0]);
});

test('known targets classify missing, exact and excess hours today and on past days', () => {
  for (const isToday of [false, true]) {
    expect(dayStatus({ worked: 500, expected: 510, goal: null, isToday })).toEqual({
      kind: 'under',
      missingMinutes: 10,
    });
    expect(dayStatus({ worked: 510, expected: 510, goal: null, isToday })).toEqual({
      kind: 'met',
      percent: 100,
    });
    expect(dayStatus({ worked: 520, expected: 510, goal: null, isToday })).toEqual({
      kind: 'over',
      extraMinutes: 10,
      percent: 102,
    });
  }
});

test('holidays and other zero-hour days stay neutral even with recorded work', () => {
  expect(dayStatus({ worked: 118, expected: 0, goal: 0, isToday: false })).toEqual({
    kind: 'off',
  });
  expect(dayBarHeights({ worked: 118, goal: 0, biggestDay: 510 }).fill).toBeGreaterThan(0);
  expect(dayStatus({ worked: 0, expected: 0, goal: 0, isToday: false })).toEqual({ kind: 'off' });
});

// Regression (owner, 2026-12-10): a day of time off has to say "Férias", so the week keeps why a
// day has no target. A holiday inside the time off is still the person's Férias.
test('each day says whether it is off for time off (Férias) or for a holiday', () => {
  const days = weekDays(
    dates,
    [],
    [],
    schedule,
    [{ id: 'off', startsOn: '2026-11-30', endsOn: '2026-12-01', note: null }],
    [
      { holidayOn: '2026-11-27', isAnnual: false },
      { holidayOn: '2026-12-01', isAnnual: false },
    ],
  );
  expect(days.map((day) => day.offReason)).toEqual([
    null,
    'holiday',
    null,
    null,
    'timeOff',
    'timeOff',
    null,
  ]);
  expect(days.map((day) => day.expectedMinutes)).toEqual([510, 0, 0, 0, 0, 0, 510]);
});

test('a day of time off is its own status, with or without hours logged on it', () => {
  for (const worked of [0, 90])
    expect(
      dayStatus({ worked, expected: 0, goal: 0, isToday: false, offReason: 'timeOff' }),
    ).toEqual({ kind: 'timeOff' });
  expect(
    dayStatus({ worked: 0, expected: 0, goal: 0, isToday: false, offReason: 'holiday' }),
  ).toEqual({ kind: 'off' });
});
