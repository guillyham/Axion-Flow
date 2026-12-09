// A dropped card moves in the loaded columns at once, before the server answers; these are the
// list and count changes the board makes then (useCardMoves.ts).
import type { TaskResponse } from '@rr/shared';
import { expect, test } from 'vitest';
import {
  withCountMoved,
  withoutTask,
  withTaskAt,
  withTaskInPlace,
  withTaskReplaced,
} from './cardMoves.js';
import type { ColumnTasks } from './columnTasks.js';

function task(number: number, stageId = 'doing'): TaskResponse {
  return { id: `t${number}`, number, stageId, title: `Tarefa ${number}` } as TaskResponse;
}

const column = (...numbers: number[]): ColumnTasks => ({
  items: numbers.map((number) => task(number)),
  nextCursor: 'more',
});

const numbers = (loaded: ColumnTasks) => loaded.items.map((item) => item.number);

test('a card taken out of a column leaves the others in order', () => {
  expect(numbers(withoutTask(column(1, 2, 3), 't2'))).toEqual([1, 3]);
});

test('a column without the card stays the same object, so it does not draw again', () => {
  const loaded = column(1, 2);
  expect(withoutTask(loaded, 't9')).toBe(loaded);
  expect(withTaskReplaced(loaded, task(9))).toBe(loaded);
});

test('a card dropped into a column lands at the drop place', () => {
  expect(numbers(withTaskAt(column(1, 2, 3), task(7), 1))).toEqual([1, 7, 2, 3]);
});

test('a card dropped past the loaded cards lands after the last one loaded', () => {
  const dropped = withTaskAt(column(1, 2), task(7), 99);
  expect(numbers(dropped)).toEqual([1, 2, 7]);
  expect(dropped.nextCursor).toBe('more');
});

test('a card reordered in its own column is not shown twice', () => {
  expect(numbers(withTaskAt(column(1, 2, 3), task(3), 0))).toEqual([3, 1, 2]);
});

test('the server’s answer replaces the card where it is', () => {
  const answered = { ...task(2), title: 'Do servidor' };
  const replaced = withTaskReplaced(column(1, 2, 3), answered);
  expect(replaced.items[1]).toBe(answered);
});

test('in an automatic column, the server’s answer goes where its position puts it', () => {
  const placed = (number: number, position: string) => ({ ...task(number), position });
  const loaded: ColumnTasks = {
    items: [placed(1, 'a0'), placed(7, 'a0V'), placed(2, 'a1'), placed(3, 'a2')],
    nextCursor: null,
  };

  // Dropped second from the top, the server put it between 2 and 3 (Organizar coluna, Automático).
  const answered = placed(7, 'a1V');

  expect(numbers(withTaskInPlace(loaded, answered))).toEqual([1, 2, 7, 3]);
  expect(withTaskInPlace(loaded, answered).items[2]).toBe(answered);
});

test('a card moved to another column takes one from the count of the first and gives it to the other', () => {
  const counts = new Map([
    ['doing', 200],
    ['paused', 0],
  ]);
  expect(withCountMoved(counts, 'doing', 'paused')).toEqual(
    new Map([
      ['doing', 199],
      ['paused', 1],
    ]),
  );
});

test('a card reordered within its column leaves the counts as they are', () => {
  const counts = new Map([['doing', 3]]);
  expect(withCountMoved(counts, 'doing', 'doing')).toBe(counts);
});
