// @vitest-environment happy-dom
// The # picker remembers which of its filters are on.
import { beforeEach, expect, test } from 'vitest';
import {
  DEFAULT_TASK_LINK_FILTERS,
  loadTaskLinkFilters,
  saveTaskLinkFilters,
} from './taskLinkFilterChoice.js';

beforeEach(() => {
  localStorage.clear();
});

test('with nothing saved the picker opens on this board, open and mine off', () => {
  expect(loadTaskLinkFilters()).toEqual({ isThisBoard: true, isOpen: false, isMine: false });
});

test('the saved choice comes back', () => {
  saveTaskLinkFilters({ isThisBoard: false, isOpen: true, isMine: true });
  expect(loadTaskLinkFilters()).toEqual({ isThisBoard: false, isOpen: true, isMine: true });
});

test('a damaged saved value falls back to the defaults, field by field', () => {
  localStorage.setItem('rr.taskLinkFilters', '{"isOpen": true, "isMine": "yes"}');
  expect(loadTaskLinkFilters()).toEqual({ ...DEFAULT_TASK_LINK_FILTERS, isOpen: true });
  localStorage.setItem('rr.taskLinkFilters', 'not json');
  expect(loadTaskLinkFilters()).toEqual(DEFAULT_TASK_LINK_FILTERS);
});
