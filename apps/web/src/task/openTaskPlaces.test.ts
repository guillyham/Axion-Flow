import { describe, expect, it } from 'vitest';
import { taskNumberOfPath, whereTaskIsOpen } from './openTaskPlaces.js';

describe('whereTaskIsOpen', () => {
  it('finds the task among the open tabs', () => {
    expect(whereTaskIsOpen(7, { taskTabs: [3, 7], miniWindowNumbers: [] })).toBe('tab');
  });

  it('finds the task in a mini window', () => {
    expect(whereTaskIsOpen(7, { taskTabs: [3], miniWindowNumbers: [7] })).toBe('miniWindow');
  });

  it('prefers the tab when the task is in both', () => {
    expect(whereTaskIsOpen(7, { taskTabs: [7], miniWindowNumbers: [7] })).toBe('tab');
  });

  it('says nothing is open for a task in neither', () => {
    expect(whereTaskIsOpen(7, { taskTabs: [3], miniWindowNumbers: [4] })).toBeNull();
  });
});

describe('taskNumberOfPath', () => {
  it('reads the number of a task page', () => {
    expect(taskNumberOfPath('/tasks/12')).toBe(12);
  });

  it('is null for any other page', () => {
    expect(taskNumberOfPath('/boards/12')).toBeNull();
    expect(taskNumberOfPath('/tasks/abc')).toBeNull();
    expect(taskNumberOfPath('/tasks/0')).toBeNull();
  });
});
