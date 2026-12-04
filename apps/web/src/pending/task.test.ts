import { describe, expect, it } from 'vitest';
import { useTaskPresence } from './task.js';

// Until the API serves these, every task reads as empty: nothing made up, nothing to undo later.
describe('the task data that has no backend yet', () => {
  it('has nobody here', () => {
    expect(useTaskPresence(64004)).toEqual([]);
  });
});
