import { describe, expect, it } from 'vitest';
import { taskWindowSearch } from './taskAddress.js';

describe('taskWindowSearch', () => {
  it('reads the task to show in the window from ?task=<number>', () => {
    expect(taskWindowSearch({ task: 12 })).toEqual({ task: 12 });
    expect(taskWindowSearch({ task: '12' })).toEqual({ task: 12 });
  });

  it('opens no window for a missing or bad number', () => {
    expect(taskWindowSearch({})).toEqual({});
    expect(taskWindowSearch({ task: 'abc' })).toEqual({});
    expect(taskWindowSearch({ task: 0 })).toEqual({});
    expect(taskWindowSearch({ task: -4 })).toEqual({});
  });
});
