import {
  defaultWorkSchedule,
  setWorkScheduleBody,
  timeOffBody,
  timeOffProblems,
  workDayProblems,
  type WorkDay,
} from './work-schedule.js';

const monday: WorkDay = {
  weekday: 'monday',
  workMinutes: 480,
  startsAt: '08:00',
  endsAt: '18:00',
  lunchStartsAt: '12:00',
  lunchEndsAt: '13:00',
};

test('a day with its shift and lunch inside it has no problems', () => {
  expect(workDayProblems(monday)).toEqual([]);
});

test('a day off has no hours and no times, and no problems', () => {
  const sunday: WorkDay = {
    weekday: 'sunday',
    workMinutes: 0,
    startsAt: null,
    endsAt: null,
    lunchStartsAt: null,
    lunchEndsAt: null,
  };
  expect(workDayProblems(sunday)).toEqual([]);
});

test('a shift must finish after it starts', () => {
  expect(workDayProblems({ ...monday, endsAt: '08:00' })).toContain('shift_ends_before_start');
  expect(workDayProblems({ ...monday, endsAt: '07:00' })).toContain('shift_ends_before_start');
});

test('a shift needs both its start and its finish', () => {
  expect(workDayProblems({ ...monday, endsAt: null })).toContain('shift_incomplete');
});

test('lunch must finish after it starts and sit inside the shift', () => {
  expect(workDayProblems({ ...monday, lunchEndsAt: '11:00' })).toContain('lunch_ends_before_start');
  expect(workDayProblems({ ...monday, lunchStartsAt: '07:30' })).toContain('lunch_outside_shift');
  expect(workDayProblems({ ...monday, lunchEndsAt: '18:30' })).toContain('lunch_outside_shift');
  expect(workDayProblems({ ...monday, lunchStartsAt: null })).toContain('lunch_incomplete');
});

test('lunch without a shift is refused', () => {
  const day = { ...monday, startsAt: null, endsAt: null };
  expect(workDayProblems(day)).toContain('lunch_outside_shift');
});

test('the default week is eight hours Monday to Friday and days off at the weekend', () => {
  const week = defaultWorkSchedule();
  expect(week.map((day) => day.weekday)).toEqual([
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
  ]);
  expect(week.map((day) => day.workMinutes)).toEqual([480, 480, 480, 480, 480, 0, 0]);
  for (const day of week) expect(workDayProblems(day)).toEqual([]);
});

test('setWorkScheduleBody takes the seven weekdays once each, and refuses a broken day', () => {
  const week = defaultWorkSchedule();
  expect(setWorkScheduleBody.safeParse({ days: week }).success).toBe(true);

  const twoMondays = [...week.slice(0, 6), { ...week[0]! }];
  expect(setWorkScheduleBody.safeParse({ days: twoMondays }).success).toBe(false);

  const lateLunch = week.map((day, index) =>
    index === 0 ? { ...day, lunchStartsAt: '17:30', lunchEndsAt: '18:30' } : day,
  );
  const result = setWorkScheduleBody.safeParse({ days: lateLunch });
  expect(result.success).toBe(false);
  expect(JSON.stringify(result.error?.issues)).toContain('lunch_outside_shift');
});

test('a day cannot have more than 24 hours or a time that is no clock time', () => {
  const week = defaultWorkSchedule();
  const tooLong = week.map((day, index) => (index === 0 ? { ...day, workMinutes: 1441 } : day));
  expect(setWorkScheduleBody.safeParse({ days: tooLong }).success).toBe(false);
  const badTime = week.map((day, index) => (index === 0 ? { ...day, startsAt: '8h' } : day));
  expect(setWorkScheduleBody.safeParse({ days: badTime }).success).toBe(false);
});

test('time off may be one day, never end before it starts, and the note is optional', () => {
  expect(timeOffProblems({ startsOn: '2026-12-01', endsOn: '2026-12-01' })).toEqual([]);
  expect(timeOffProblems({ startsOn: '2026-12-10', endsOn: '2026-12-01' })).toEqual([
    'time_off_ends_before_start',
  ]);
  expect(timeOffBody.safeParse({ startsOn: '2026-12-01', endsOn: '2026-12-20' }).success).toBe(
    true,
  );
  expect(
    timeOffBody.safeParse({ startsOn: '2026-12-10', endsOn: '2026-12-01', note: 'Férias' }).success,
  ).toBe(false);
});

test('time off lasts at most a year, so a typo in the year is caught', () => {
  expect(timeOffProblems({ startsOn: '2026-01-01', endsOn: '2026-12-31' })).toEqual([]);
  expect(timeOffProblems({ startsOn: '2026-12-01', endsOn: '2062-12-01' })).toEqual([
    'time_off_too_long',
  ]);
});
