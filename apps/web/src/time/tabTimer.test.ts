import { describe, expect, it } from 'vitest';
import { tabTimerState } from './tabTimer.js';

const running = {
  running: {
    entryId: 'E1',
    taskNumber: 7,
    taskTitle: 'Boleto',
    startedAt: '2026-11-29T12:00:00.000Z',
  },
};

describe('tabTimerState', () => {
  it('reads running on the tab of the task whose timer runs', () => {
    expect(tabTimerState(running, 7)).toBe('running');
  });

  it('reads stopped on every other tab, and while the timer loads', () => {
    expect(tabTimerState(running, 8)).toBe('stopped');
    expect(tabTimerState({ running: null }, 7)).toBe('stopped');
    expect(tabTimerState(undefined, 7)).toBe('stopped');
  });
});
