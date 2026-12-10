// @vitest-environment happy-dom
// Regression (owner report 2026-12-09): open Eu, open task N from it, close the task, and you
// landed on the board. Closing a task's tab now goes back to the screen it was opened from, as it
// was (its address keeps the filters, the order, the search and the sub-tab), or to the task it
// was opened from while that one is still a tab; with neither, the strip goes on as before: the
// next tab, else the board.
import { afterEach, describe, expect, test } from 'vitest';
import {
  forgetTaskOrigin,
  rememberTaskOrigin,
  taskOriginOf,
  whereToGoAfterClosing,
} from './taskOrigins.js';

afterEach(() => {
  sessionStorage.clear();
});

describe('whereToGoAfterClosing', () => {
  const euWithFilters = {
    href: '/eu?tab=created&sort=due&direction=desc',
    scroll: { 'eu-list': { top: 640, left: 0 } },
  };

  test('a task opened from Eu goes back to Eu with its view and scroll, even with other tabs open', () => {
    expect(
      whereToGoAfterClosing({ origin: euWithFilters, tabsLeft: [7, 9], nextTab: 9, boardId: 'b1' }),
    ).toEqual({
      kind: 'screen',
      href: euWithFilters.href,
      scroll: { 'eu-list': { top: 640, left: 0 } },
    });
  });

  test('a task opened from another task goes back to that task while its tab is open', () => {
    const fromTask = { href: '/tasks/7', scroll: {} };

    expect(
      whereToGoAfterClosing({ origin: fromTask, tabsLeft: [7, 9], nextTab: 9, boardId: 'b1' }),
    ).toEqual({ kind: 'task', number: 7 });
    expect(
      whereToGoAfterClosing({ origin: fromTask, tabsLeft: [9], nextTab: 9, boardId: 'b1' }),
    ).toEqual({ kind: 'task', number: 9 });
  });

  test('without an origin the strip works as before: the next tab, else the board, else Quadros', () => {
    expect(
      whereToGoAfterClosing({ origin: null, tabsLeft: [9], nextTab: 9, boardId: 'b1' }),
    ).toEqual({ kind: 'task', number: 9 });
    expect(
      whereToGoAfterClosing({ origin: null, tabsLeft: [], nextTab: null, boardId: 'b1' }),
    ).toEqual({ kind: 'board', boardId: 'b1' });
    expect(
      whereToGoAfterClosing({ origin: null, tabsLeft: [], nextTab: null, boardId: null }),
    ).toEqual({ kind: 'boards' });
  });
});

describe('the remembered origins', () => {
  test('each task keeps the last place it was opened from, until it is forgotten', () => {
    rememberTaskOrigin(12, { href: '/eu', scroll: {} });
    rememberTaskOrigin(12, {
      href: '/tarefas?filter=open',
      scroll: { page: { top: 300, left: 0 } },
    });
    rememberTaskOrigin(13, { href: '/equipes', scroll: { page: { top: 80, left: 0 } } });

    expect(taskOriginOf(12)).toEqual({
      href: '/tarefas?filter=open',
      scroll: { page: { top: 300, left: 0 } },
    });
    forgetTaskOrigin(12);
    expect(taskOriginOf(12)).toBeNull();
    expect(taskOriginOf(13)).toEqual({ href: '/equipes', scroll: { page: { top: 80, left: 0 } } });
  });

  test('an address of another site is never remembered as an origin', () => {
    rememberTaskOrigin(12, { href: 'https://example.com/eu', scroll: {} });
    rememberTaskOrigin(13, { href: '//example.com/eu', scroll: {} });

    expect(taskOriginOf(12)).toBeNull();
    expect(taskOriginOf(13)).toBeNull();
  });

  test('what storage holds that is not an origin list is ignored', () => {
    sessionStorage.setItem('rr.taskOrigins', '{not json');

    expect(taskOriginOf(12)).toBeNull();
  });
});
