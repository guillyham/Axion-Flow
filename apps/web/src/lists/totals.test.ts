import type { WorkTotals } from '@rr/shared';
import { hoursProgress, tasksProgress, totalSeconds } from './totals.js';

/** A row with no tasks at all. */
const noTotals: WorkTotals = {
  taskCount: 0,
  deliveredTaskCount: 0,
  notAssignedTaskCount: 0,
  queuedTaskCount: 0,
  workingTaskCount: 0,
  estimateMinutes: 0,
  estimatedTaskCount: 0,
  workedSeconds: 0,
  remainingSeconds: 0,
};

const totals: WorkTotals = {
  ...noTotals,
  taskCount: 4,
  deliveredTaskCount: 1,
  estimateMinutes: 810,
  estimatedTaskCount: 4,
  workedSeconds: 270 * 60,
  remainingSeconds: 510 * 60,
};

test('Horas totais are the hours worked plus the hours left', () => {
  expect(totalSeconds(totals)).toBe(780 * 60);
});

test('Horas % is the share of the total already worked, rounded', () => {
  // 270 of 780 minutes.
  expect(hoursProgress(totals)).toBe(35);
});

test('Horas % has nothing to show when no task has an estimate', () => {
  expect(hoursProgress({ ...totals, estimatedTaskCount: 0, remainingSeconds: 0 })).toBeNull();
  expect(hoursProgress(noTotals)).toBeNull();
});

test('Horas % is 100 once only worked hours are left in the total', () => {
  expect(hoursProgress({ ...totals, remainingSeconds: 0 })).toBe(100);
});

test('Tarefas % is the share delivered, and nothing without tasks', () => {
  expect(tasksProgress(totals)).toBe(25);
  expect(tasksProgress(noTotals)).toBeNull();
});
