import { describe, expect, it } from 'vitest';
import { parseTaskNumber } from '../task/taskAddress.js';
import { activeTab } from './TabStrip.js';

describe('activeTab', () => {
  it('reads a task tab from /tasks/<number>', () => {
    expect(activeTab('/tasks/64004')).toEqual({ task: 64004, board: null });
    expect(activeTab('/tasks/7/')).toEqual({ task: 7, board: null });
  });

  it('reads the board tab from /boards/<id>', () => {
    expect(activeTab('/boards/01JBOARD')).toEqual({ task: null, board: '01JBOARD' });
  });

  it('is neither on the boards list or anywhere else', () => {
    expect(activeTab('/boards')).toEqual({ task: null, board: null });
    expect(activeTab('/tasks/abc')).toEqual({ task: null, board: null });
    expect(activeTab('/')).toEqual({ task: null, board: null });
  });
});
describe('parseTaskNumber', () => {
  it('accepts positive whole numbers only', () => {
    expect(parseTaskNumber('12')).toBe(12);
    expect(parseTaskNumber('0')).toBeNull();
    expect(parseTaskNumber('-3')).toBeNull();
    expect(parseTaskNumber('1.5')).toBeNull();
    expect(parseTaskNumber('12abc')).toBeNull();
    expect(parseTaskNumber('99999999999999999999')).toBeNull();
  });
});
