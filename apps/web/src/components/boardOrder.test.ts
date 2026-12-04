import { describe, expect, it } from 'vitest';
import { newestBoard, newestNumberFirst, numberedNameStems } from './boardOrder.js';

const board = (id: string, name: string) => ({ id, name });
const namesOf = (boards: readonly { name: string }[]) => boards.map((item) => item.name);

describe('newestNumberFirst', () => {
  it('puts the highest number first among boards that share a name', () => {
    const boards = [board('a', 'Sprint 150'), board('b', 'Sprint 161'), board('c', 'Sprint 99')];
    expect(namesOf(newestNumberFirst(boards))).toEqual(['Sprint 161', 'Sprint 150', 'Sprint 99']);
  });

  it('keeps different names from A to Z, ignoring case and accents', () => {
    const boards = [board('a', 'Futuro'), board('b', 'especificação'), board('c', 'Backlog')];
    expect(namesOf(newestNumberFirst(boards))).toEqual(['Backlog', 'especificação', 'Futuro']);
  });

  it('puts the name with no number before its numbered boards', () => {
    const boards = [board('a', 'Sprint 10'), board('b', 'Sprint'), board('c', 'Sprint 2')];
    expect(namesOf(newestNumberFirst(boards))).toEqual(['Sprint', 'Sprint 10', 'Sprint 2']);
  });

  it('sorts each name group on its own', () => {
    const boards = [
      board('a', 'Sprint 3'),
      board('b', 'Release 1'),
      board('c', 'Sprint 12'),
      board('d', 'Release 2'),
    ];
    expect(namesOf(newestNumberFirst(boards))).toEqual([
      'Release 2',
      'Release 1',
      'Sprint 12',
      'Sprint 3',
    ]);
  });

  it('keeps boards with the same name in id order, and leaves the input alone', () => {
    const boards = [board('2', 'Freela'), board('1', 'Freela')];
    expect(newestNumberFirst(boards).map((item) => item.id)).toEqual(['1', '2']);
    expect(boards.map((item) => item.id)).toEqual(['2', '1']);
  });
});

describe('newestBoard', () => {
  it('is the board with the highest number, whatever its name', () => {
    const boards = [board('a', 'Sprint 150'), board('b', 'Release 9'), board('c', 'Sprint 161')];
    expect(newestBoard(boards)?.name).toBe('Sprint 161');
  });

  it('with no numbered board, is the first in list order', () => {
    expect(newestBoard([board('a', 'Futuro'), board('b', 'Backlog')])?.name).toBe('Backlog');
  });

  it('is null with no boards', () => {
    expect(newestBoard([])).toBeNull();
  });
});

describe('numberedNameStems', () => {
  it('names each family of numbered boards once, A→Z, as "a sprint atual dos quadros" offers them', () => {
    const boards = [
      board('a', 'Sprint 150'),
      board('b', 'Release Mobile 9'),
      board('c', 'Sprint 161'),
      board('d', 'Especificação'),
      board('e', 'sprint 3'),
    ];
    expect(numberedNameStems(boards)).toEqual(['Release Mobile', 'Sprint']);
  });
});
