// @vitest-environment happy-dom
// The board's remembered place (boardScroll.ts): kept per board for this browser tab.
// The coming back itself is checked in a browser: e2e/board-scroll-return.regression.spec.ts.
import { afterEach, expect, test } from 'vitest';
import { rememberBoardPlace, rememberedBoardPlace } from './boardScroll.js';

afterEach(() => {
  sessionStorage.clear();
});

test('each board keeps the place it was last left at', () => {
  rememberBoardPlace('board-a', { board: { top: 0, left: 1500 } });
  rememberBoardPlace('board-b', { 'stage-1': { top: 600, left: 0 } });
  rememberBoardPlace('board-a', { board: { top: 0, left: 300 } });

  expect(rememberedBoardPlace('board-a')).toEqual({ board: { top: 0, left: 300 } });
  expect(rememberedBoardPlace('board-b')).toEqual({ 'stage-1': { top: 600, left: 0 } });
});

test('a board never left has no place to go back to', () => {
  expect(rememberedBoardPlace('board-a')).toEqual({});
});

test('what storage holds that is not a place is ignored', () => {
  sessionStorage.setItem('rr.boardScroll', '{not json');
  expect(rememberedBoardPlace('board-a')).toEqual({});

  sessionStorage.setItem('rr.boardScroll', JSON.stringify({ 'board-a': { board: 1500 } }));
  expect(rememberedBoardPlace('board-a')).toEqual({});
});
