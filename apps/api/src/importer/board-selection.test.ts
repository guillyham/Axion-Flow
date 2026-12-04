// How `--boards` reads its selectors and finds the boards they name.
import { describe, expect, test } from 'vitest';
import { chooseBoards, parseBoardSelectors } from './board-selection.js';

const boards = [
  { id: 576515, name: 'Sprint 150' },
  { id: 577760, name: 'Sprint 151' },
  { id: 578804, name: 'Sprint 152' },
  { id: 288400, name: 'Desenvolvimento' },
];

describe('parseBoardSelectors', () => {
  test('selectors are separated by commas, and spaces inside names stay', () => {
    expect(parseBoardSelectors('Sprint 150..152, Desenvolvimento,')).toEqual([
      'Sprint 150..152',
      'Desenvolvimento',
    ]);
  });

  test('no option means every board', () => {
    expect(parseBoardSelectors(undefined)).toBeUndefined();
  });
});

describe('chooseBoards', () => {
  test('a range names every number from its first to its last', () => {
    const chosen = chooseBoards(['Sprint 150..152'], boards);

    expect(chosen.map((board) => board.id)).toEqual([576515, 577760, 578804]);
  });

  test('an id, a name in another case and a repeat each choose a board once', () => {
    const chosen = chooseBoards(['288400', 'sprint 151', 'Sprint 151'], boards);

    expect(chosen.map((board) => board.name)).toEqual(['Desenvolvimento', 'Sprint 151']);
  });

  test('every selector that finds no board is named in the error', () => {
    expect(() => chooseBoards(['Sprint 151..154', 'Marketing'], boards)).toThrow(
      'No board named: Sprint 153, Sprint 154, Marketing',
    );
  });

  test('a range that ends before it starts is refused', () => {
    expect(() => chooseBoards(['Sprint 152..150'], boards)).toThrow(/ends before it starts/);
  });
});
