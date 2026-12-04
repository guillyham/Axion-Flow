// The ring, share and projection maths of the capacity block.
import type { CapacityTaskLoad } from '@rr/shared';
import {
  occupancyLevel,
  occupancyPercent,
  projectedOccupancy,
  projectionBar,
  ringFill,
  taskProgressParts,
  topTasks,
} from './occupancy.js';

/** An open task of `allocatedMinutes`, of which `workedMinutes` are already worked. */
const task = (number: number, allocatedMinutes: number, workedMinutes = 0): CapacityTaskLoad => ({
  number,
  title: `Tarefa ${number}`,
  boardName: 'Sprint',
  isOnThisBoard: true,
  hasEstimate: true,
  estimateMinutes: allocatedMinutes,
  isOpen: true,
  isPlanned: false,
  workedMinutes,
  remainingMinutes: allocatedMinutes - workedMinutes,
  isOverEstimate: false,
  allocatedMinutes,
  allocatedWorkedMinutes: workedMinutes,
  allocatedRemainingMinutes: allocatedMinutes - workedMinutes,
});

test('31 h of 40 h is 78% and stays in the normal colour', () => {
  expect(occupancyPercent(31 * 60, 40 * 60)).toBe(78);
  expect(occupancyLevel(31 * 60, 40 * 60)).toBe('ok');
});

test('the ring warns from 80% and turns to danger only above 100%', () => {
  expect(occupancyLevel(32 * 60, 40 * 60)).toBe('warning');
  expect(occupancyLevel(40 * 60, 40 * 60)).toBe('warning');
  expect(occupancyLevel(41 * 60, 40 * 60)).toBe('danger');
});

test('the Felipe report reads as danger, with the ring full and not overdrawn', () => {
  expect(occupancyPercent(40770, 4800)).toBe(849);
  expect(occupancyLevel(40770, 4800)).toBe('danger');
  expect(ringFill(40770, 4800)).toBe(1);
  expect(ringFill(1200, 4800)).toBe(0.25);
});

test('a period with no hours has no percentage; any work in it is over', () => {
  expect(occupancyPercent(60, 0)).toBeNull();
  expect(occupancyLevel(60, 0)).toBe('danger');
  expect(occupancyLevel(0, 0)).toBe('ok');
  expect(ringFill(0, 0)).toBe(0);
});

test('the top three tasks show and the rest sum up as one line, worked and still to do', () => {
  const tasks = [task(1, 600), task(2, 300), task(3, 240), task(4, 60, 20), task(5, 30, 30)];
  expect(topTasks(tasks)).toEqual({
    shown: tasks.slice(0, 3),
    rest: { count: 2, minutes: 90, workedMinutes: 50, remainingMinutes: 40 },
  });
  expect(topTasks(tasks.slice(0, 2)).rest).toEqual({
    count: 0,
    minutes: 0,
    workedMinutes: 0,
    remainingMinutes: 0,
  });
});

test('a suggestion says what the period becomes, and whether that passes the capacity', () => {
  expect(projectedOccupancy(31 * 60, 4 * 60, 40 * 60)).toEqual({ percent: 88, passes: false });
  expect(projectedOccupancy(31 * 60, 11 * 60, 40 * 60)).toEqual({ percent: 105, passes: true });
  expect(projectedOccupancy(40 * 60, 0, 40 * 60)).toEqual({ percent: 100, passes: false });
  expect(projectedOccupancy(0, 60, 0)).toBeNull();
});

// The bar is the task itself, worked solid and still to do striped across its whole width (owner,
// 2026-12-03: "the remaining portion of the bar should all be with the style, not empty").
test('a task 1 h into 3 h fills a third solid and the rest striped', () => {
  const parts = taskProgressParts(task(1, 180, 60));
  expect(parts.workedPercent).toBeCloseTo(33.33, 1);
  expect(parts.remainingPercent).toBeCloseTo(66.67, 1);
});

test('a task nobody worked on yet is all striped', () => {
  expect(taskProgressParts(task(1, 180))).toEqual({ workedPercent: 0, remainingPercent: 100 });
});

test('a task worked past its estimate is all solid', () => {
  const over = { ...task(1, 720, 840), remainingMinutes: 0, isOverEstimate: true };
  expect(taskProgressParts(over)).toEqual({ workedPercent: 100, remainingPercent: 0 });
});

test('a delivered task under its estimate shows what it used and nothing left to do', () => {
  const delivered = { ...task(1, 300, 240), isOpen: false, remainingMinutes: 0 };
  expect(taskProgressParts(delivered)).toEqual({ workedPercent: 80, remainingPercent: 0 });
});

test('a task without an estimate is solid once anyone worked on it', () => {
  const ongoing = {
    ...task(1, 90, 90),
    hasEstimate: false,
    estimateMinutes: null,
    remainingMinutes: null,
  };
  expect(taskProgressParts(ongoing)).toEqual({ workedPercent: 100, remainingPercent: 0 });
});

// A suggestion's bar: the person's occupancy now, solid, and what the task adds, striped.
test('a 7h30 task on 16 h of 80 h shows 20% now and 29% after', () => {
  expect(projectionBar(16 * 60, 450, 80 * 60)).toEqual({
    nowPercent: 20,
    addedPercent: 9.375,
    before: 20,
    after: 29,
    passes: false,
  });
});

test('a task that passes the capacity fills the bar and says so', () => {
  expect(projectionBar(76 * 60, 600, 80 * 60)).toEqual({
    nowPercent: 95,
    addedPercent: 5,
    before: 95,
    after: 108,
    passes: true,
  });
});

test('a period with no hours has no bar to show', () => {
  expect(projectionBar(0, 60, 0)).toBeNull();
});
