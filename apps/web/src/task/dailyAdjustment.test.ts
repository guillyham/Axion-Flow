// The preview and submitted deduction use the person who owns the selected day's records.
import { adjustmentPerson, boundedAdjustment } from './dailyAdjustment.js';

const me = { id: 'gt', name: 'G T' };
const people = [
  {
    userId: 'gt',
    userName: 'G T',
    items: [{ workedOn: '2026-12-01', recordedSeconds: 1320, totalSeconds: 1320 }],
  },
  {
    userId: 'felipe',
    userName: 'Felipe',
    items: [{ workedOn: '2026-11-29', recordedSeconds: 3484, totalSeconds: 3484 }],
  },
];
test('chooses the only recorded person on the selected day when adjustment of others is allowed', () => {
  expect(adjustmentPerson(people, me, '2026-11-29', null, true)).toEqual({
    userId: 'felipe',
    userName: 'Felipe',
    recordedSeconds: 3484,
    totalSeconds: 3484,
  });
  expect(adjustmentPerson(people, me, '2026-12-01', null, true).userId).toBe('gt');
});
test('a manual choice is respected and another person cannot be selected without permission', () => {
  expect(adjustmentPerson(people, me, '2026-11-29', 'gt', true).userId).toBe('gt');
  expect(adjustmentPerson(people, me, '2026-11-29', 'felipe', false)).toEqual({
    userId: 'gt',
    userName: 'G T',
    recordedSeconds: 0,
    totalSeconds: 0,
  });
});
test('does not guess between multiple other people and keeps an empty day at zero', () => {
  expect(
    adjustmentPerson([...people, { ...people[1]!, userId: 'other' }], me, '2026-11-29', null, true)
      .userId,
  ).toBe('gt');
  expect(adjustmentPerson([], me, '2026-11-29', null, true).totalSeconds).toBe(0);
});
test('a deduction preserves seconds, can reach exactly zero and never exceeds the recorded balance', () => {
  expect(boundedAdjustment(-3480, 3484)).toBe(-3480);
  expect(boundedAdjustment(-3540, 3484)).toBe(-3484);
  expect(boundedAdjustment(-3484, 3484)).toBe(-3484);
  expect(boundedAdjustment(-60, 0)).toBe(0);
  expect(boundedAdjustment(900, 0)).toBe(900);
});
