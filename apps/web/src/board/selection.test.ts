import { describe, expect, it } from 'vitest';
import { onlyPresent, toggled, withAll } from './selection.js';

describe('toggled', () => {
  it('adds a task that was not selected', () => {
    expect([...toggled(new Set([1]), 2)]).toEqual([1, 2]);
  });

  it('removes a task that was selected', () => {
    expect([...toggled(new Set([1, 2]), 1)]).toEqual([2]);
  });

  it('never changes the selection it was given', () => {
    const before = new Set([1]);
    toggled(before, 2);
    expect([...before]).toEqual([1]);
  });
});

describe('withAll', () => {
  it('adds every task of a column to what was already selected', () => {
    expect([...withAll(new Set([9]), [1, 2, 9])]).toEqual([9, 1, 2]);
  });
});

describe('onlyPresent', () => {
  it('forgets selected tasks that left the board', () => {
    expect([...onlyPresent(new Set([1, 2, 3]), [3, 1, 7])]).toEqual([1, 3]);
  });

  it('answers the same selection when nothing left, so React keeps its state', () => {
    const selection = new Set([1, 2]);
    expect(onlyPresent(selection, [1, 2, 3])).toBe(selection);
  });
});
