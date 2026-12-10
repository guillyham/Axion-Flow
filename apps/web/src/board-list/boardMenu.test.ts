// Quadros' ⋯ offers on each board what the server lets the person do there (`allowedBoardActions`),
// never by being the board's admin alone.
import type { BoardAction } from '@rr/shared';
import { expect, test } from 'vitest';
import { boardMenuEntries } from './boardMenu.js';

const entriesWith = (...allowedBoardActions: BoardAction[]) =>
  boardMenuEntries({ allowedBoardActions });

test('each entry follows its own switch on that board', () => {
  expect(entriesWith('boards.edit_settings')).toEqual({
    lock: true,
    settings: true,
    delete: false,
  });
  expect(entriesWith('boards.manage_members')).toEqual({
    lock: false,
    settings: true,
    delete: false,
  });
  expect(entriesWith('boards.manage_rules')).toEqual({
    lock: false,
    settings: true,
    delete: false,
  });
  expect(entriesWith('boards.archive')).toEqual({ lock: false, settings: false, delete: true });
});

test('with nothing allowed there, or only the stages (changed on the board itself), no menu', () => {
  expect(entriesWith()).toBeNull();
  expect(entriesWith('boards.edit_stages')).toBeNull();
});
