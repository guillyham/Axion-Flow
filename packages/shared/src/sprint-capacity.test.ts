// Sprint capacity: inclusive company days, configured schedules, holidays and time off.
import fc from 'fast-check';
import { sprintCapacityMinutes } from './sprint-capacity.js';
import { defaultWorkSchedule } from './schemas/work-schedule.js';

const period = { startsOn: '2026-11-02', endsOn: '2026-11-15' };
test('Users a, b and c each work 40 h a week, Monday to Friday. The sprint lasts 2 weeks. Each person’s pool is 80 h, and the sprint pool is 240 h. A company holiday on one Wednesday of the sprint gives 72 h each and 216 h in total. A task estimated at 10 h on that board leaves 206 h in the sprint pool. Assigning it to a leaves a with 62 h.', () => {
  const people = ['a', 'b', 'c'];
  expect(people.map(() => sprintCapacityMinutes(period))).toEqual([4800, 4800, 4800]);
  expect(people.reduce((total) => total + sprintCapacityMinutes(period)!, 0) / 60).toBe(240);
  const holiday = { holidayOn: '2026-11-04', isAnnual: false };
  const capacities = people.map(() => sprintCapacityMinutes({ ...period, holidays: [holiday] })!);
  expect(capacities.map((minutes) => minutes / 60)).toEqual([72, 72, 72]);
  expect(capacities.reduce((sum, minutes) => sum + minutes, 0) / 60 - 10).toBe(206);
  expect(capacities[0]! / 60 - 10).toBe(62);
});
test('part-time, time off across period edges, annual holidays and missing dates', () => {
  const schedule = defaultWorkSchedule().map((day) => ({
    ...day,
    workMinutes: day.workMinutes / 2,
  }));
  expect(sprintCapacityMinutes({ ...period, schedule })).toBe(40 * 60);
  expect(
    sprintCapacityMinutes({
      ...period,
      timeOff: [
        { startsOn: '2026-10-30', endsOn: '2026-11-03' },
        { startsOn: '2026-11-13', endsOn: '2026-11-20' },
      ],
    }),
  ).toBe(56 * 60);
  expect(
    sprintCapacityMinutes({ ...period, holidays: [{ holidayOn: '2020-11-04', isAnnual: true }] }),
  ).toBe(72 * 60);
  expect(sprintCapacityMinutes({ ...period, startsOn: null })).toBeNull();
});
test('capacity is nonnegative, adding a holiday never raises it, and adjacent periods add up', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 1440 }),
      fc.integer({ min: 1, max: 12 }),
      (minutes, split) => {
        const schedule = defaultWorkSchedule().map((day) => ({ ...day, workMinutes: minutes }));
        const whole = sprintCapacityMinutes({ ...period, schedule })!;
        const holiday = sprintCapacityMinutes({
          ...period,
          schedule,
          holidays: [{ holidayOn: '2026-11-04', isAnnual: false }],
        })!;
        const middle = `2026-11-${String(2 + split).padStart(2, '0')}`;
        const previous = `2026-11-${String(1 + split).padStart(2, '0')}`;
        expect(whole).toBeGreaterThanOrEqual(0);
        expect(holiday).toBeLessThanOrEqual(whole);
        expect(
          sprintCapacityMinutes({ ...period, schedule, endsOn: previous })! +
            sprintCapacityMinutes({ ...period, schedule, startsOn: middle })!,
        ).toBe(whole);
      },
    ),
  );
});
