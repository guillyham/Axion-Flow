import { describe, expect, it } from 'vitest';
import { boardNameMatches, matchingBoards, stepHighlight } from './boardSwitcherList.js';

const board = (id: string, name: string) => ({ id, name, isLocked: false, acceptsNewTasks: true });

describe('boardNameMatches', () => {
  it('ignores case and accents, both ways', () => {
    expect(boardNameMatches('Especificação', 'especificacao')).toBe(true);
    expect(boardNameMatches('Especificacao', 'ESPECIFICAÇÃO')).toBe(true);
  });

  it('finds a number inside the name', () => {
    expect(boardNameMatches('Sprint 161', '161')).toBe(true);
    expect(boardNameMatches('Sprint 160', '161')).toBe(false);
  });

  it('needs every typed word, in any order', () => {
    expect(boardNameMatches('Cliente Alfa - Custom', 'custom alfa')).toBe(true);
    expect(boardNameMatches('Cliente Alfa - Custom', 'custom freela')).toBe(false);
  });

  it('matches everything when nothing is typed', () => {
    expect(boardNameMatches('Freela', '')).toBe(true);
    expect(boardNameMatches('Freela', '   ')).toBe(true);
  });
});

describe('the order of the switcher list', () => {
  it('puts the newest sprint first, as the Quadro picker does: Sprint 161 before Sprint 150', () => {
    const boards = [board('a', 'Sprint 150'), board('b', 'Sprint 161'), board('c', 'Sprint 9')];
    expect(matchingBoards(boards, '', new Set()).map((item) => item.name)).toEqual([
      'Sprint 161',
      'Sprint 150',
      'Sprint 9',
    ]);
  });

  it('keeps different names in dictionary order, accents and case aside', () => {
    const boards = [
      board('a', 'Futuro'),
      board('b', 'especificação'),
      board('c', 'Desenvolvimento'),
    ];
    expect(matchingBoards(boards, '', new Set()).map((item) => item.name)).toEqual([
      'Desenvolvimento',
      'especificação',
      'Futuro',
    ]);
  });
});

describe('matchingBoards', () => {
  it('keeps the newest-first order among the boards that match', () => {
    const boards = [board('a', 'Sprint 61'), board('b', 'Sprint 161'), board('c', 'Freela')];
    expect(matchingBoards(boards, '61').map((item) => item.name)).toEqual([
      'Sprint 161',
      'Sprint 61',
    ]);
  });
});

describe('matchingBoards with favourites', () => {
  const boards = [
    board('a', 'Sprint 100'),
    board('b', 'Freela'),
    board('c', 'Sprint 99'),
    board('d', 'Desenvolvimento'),
  ];

  it('lists the starred boards first, each part sorted by name', () => {
    const favourites = new Set(['a', 'b']);
    expect(matchingBoards(boards, '', favourites).map((item) => item.name)).toEqual([
      'Freela',
      'Sprint 100',
      'Desenvolvimento',
      'Sprint 99',
    ]);
  });

  it('keeps starred boards first inside a search', () => {
    const favourites = new Set(['a']);
    expect(matchingBoards(boards, 'sprint', favourites).map((item) => item.name)).toEqual([
      'Sprint 100',
      'Sprint 99',
    ]);
  });
});

describe('stepHighlight', () => {
  it('moves down and up one result', () => {
    expect(stepHighlight(0, 5, 'down')).toBe(1);
    expect(stepHighlight(3, 5, 'up')).toBe(2);
  });

  it('wraps around at either end', () => {
    expect(stepHighlight(4, 5, 'down')).toBe(0);
    expect(stepHighlight(0, 5, 'up')).toBe(4);
  });

  it('has nothing to highlight without results', () => {
    expect(stepHighlight(0, 0, 'down')).toBe(-1);
  });
});
