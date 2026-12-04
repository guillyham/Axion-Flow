// The week a capacity read covers when no sprint is running: Monday to Sunday of a civil day.
import { weekContaining } from './week-capacity.js';
import { sprintCapacityMinutes } from './sprint-capacity.js';

test('a Thursday belongs to the week from the Monday before to the Sunday after', () => {
  expect(weekContaining('2026-12-03')).toEqual({ startsOn: '2026-11-30', endsOn: '2026-12-06' });
});

test('Monday starts its own week and Sunday ends the week before', () => {
  expect(weekContaining('2026-11-30')).toEqual({ startsOn: '2026-11-30', endsOn: '2026-12-06' });
  expect(weekContaining('2026-12-06')).toEqual({ startsOn: '2026-11-30', endsOn: '2026-12-06' });
});

test('a week can cross the end of the year', () => {
  expect(weekContaining('2027-01-01')).toEqual({ startsOn: '2026-12-28', endsOn: '2027-01-03' });
});

test('the week is counted with the same capacity rule as a sprint: 40 h minus a holiday', () => {
  const week = weekContaining('2026-12-03');
  expect(sprintCapacityMinutes(week)).toBe(40 * 60);
  const holiday = { holidayOn: '2026-12-02', isAnnual: false };
  expect(sprintCapacityMinutes({ ...week, holidays: [holiday] })).toBe(32 * 60);
});
