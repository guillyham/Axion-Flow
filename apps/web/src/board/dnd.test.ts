import type { TaskCardResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  columnDropId,
  columnSortId,
  finalOrder,
  locate,
  placementFor,
  stageOfColumnSortId,
  withDrop,
} from './dnd.js';

function task(number: number, stageId: string): TaskCardResponse {
  return { id: `t${number}`, number, stageId } as TaskCardResponse;
}

const numbersOf = (list: readonly TaskCardResponse[] | undefined) =>
  (list ?? []).map((t) => t.number);

function board(): Map<string, TaskCardResponse[]> {
  return new Map([
    ['backlog', [task(1, 'backlog'), task(2, 'backlog'), task(3, 'backlog')]],
    ['doing', [task(4, 'doing')]],
    ['done', []],
  ]);
}

describe('placementFor', () => {
  it('places a task right after the one above it', () => {
    expect(placementFor([4, 1, 7], 1)).toEqual({ after: 4 });
  });

  it('places the first task right before the next one', () => {
    expect(placementFor([1, 4, 7], 1)).toEqual({ before: 4 });
  });

  it('sends no neighbour for a task alone in its stage', () => {
    expect(placementFor([1], 1)).toEqual({});
  });
});

describe('locate', () => {
  it('finds a card by its number: its stage and index', () => {
    expect(locate(2, board())).toEqual({ stageId: 'backlog', index: 1 });
  });

  it('reads a column as the end of that column', () => {
    expect(locate(columnDropId('backlog'), board())).toEqual({ stageId: 'backlog', index: 3 });
    expect(locate(columnDropId('done'), board())).toEqual({ stageId: 'done', index: 0 });
  });

  it('knows nothing of a number that is not on the board', () => {
    expect(locate(99, board())).toBeNull();
  });
});

describe('withDrop', () => {
  it('shows the board as it is when nothing is being dragged', () => {
    const tasks = board();
    expect(withDrop(tasks, null)).toBe(tasks);
  });

  it('moves the dragged card to its drop column and index, with the new stage', () => {
    const shown = withDrop(board(), { number: 2, stageId: 'doing', index: 0 });
    expect(numbersOf(shown.get('backlog'))).toEqual([1, 3]);
    expect(numbersOf(shown.get('doing'))).toEqual([2, 4]);
    expect(shown.get('doing')?.[0]?.stageId).toBe('doing');
  });

  it('keeps the lists of the columns the card is not in or over, so they do not draw again', () => {
    const tasks = board();
    const shown = withDrop(tasks, { number: 2, stageId: 'doing', index: 0 });
    expect(shown.get('done')).toBe(tasks.get('done'));
  });

  it('reorders inside one column', () => {
    const shown = withDrop(board(), { number: 1, stageId: 'backlog', index: 2 });
    expect(numbersOf(shown.get('backlog'))).toEqual([2, 3, 1]);
  });

  it('fills an empty column', () => {
    const shown = withDrop(board(), { number: 4, stageId: 'done', index: 0 });
    expect(numbersOf(shown.get('doing'))).toEqual([]);
    expect(numbersOf(shown.get('done'))).toEqual([4]);
  });
});

describe('finalOrder', () => {
  it('puts the card where the card it was dropped on is, within one column', () => {
    expect(finalOrder([1, 2, 3], 1, 3)).toEqual([2, 3, 1]);
    expect(finalOrder([1, 2, 3], 3, 1)).toEqual([3, 1, 2]);
  });

  it('keeps the order when dropped on the column or on itself', () => {
    expect(finalOrder([1, 2, 3], 2, columnDropId('backlog'))).toEqual([1, 2, 3]);
    expect(finalOrder([1, 2, 3], 2, 2)).toEqual([1, 2, 3]);
  });
});

describe('columnSortId', () => {
  it('tells a dragged column apart from cards and column drop targets', () => {
    expect(stageOfColumnSortId(columnSortId('doing'))).toBe('doing');
    expect(stageOfColumnSortId(columnDropId('doing'))).toBeNull();
    expect(stageOfColumnSortId(4)).toBeNull();
  });
});
