// A column loads 30 tasks, then 20 at a time: never more than it shows, and a reload brings back as many
// tasks as were on screen, not every task of the column.
import type { Page, TaskResponse } from '@rr/shared';
import { QueriesObserver, QueryClient, type QueryObserverOptions } from '@tanstack/react-query';
import { afterEach, expect, test, vi } from 'vitest';
import { api } from '../api.js';
import {
  columnQuery,
  loadNextColumnPage,
  type ColumnKey,
  type ColumnTasks,
} from './columnTasks.js';

const COLUMN_SIZE = 75;
const column = { boardId: 'b1', stageId: 'done', order: 'newestInStage', filters: {} } as const;

/** A column of COLUMN_SIZE tasks, served as many as asked at a time; the cursor is the next index. */
function serveColumn() {
  return vi.spyOn(api, 'columnPage').mockImplementation(async (_column, cursor, limit) => {
    const start = cursor === null ? 0 : Number(cursor);
    const end = Math.min(start + limit, COLUMN_SIZE);
    const items = Array.from({ length: end - start }, (_, i) => ({ number: start + i + 1 }));
    const page = { items, nextCursor: end < COLUMN_SIZE ? String(end) : null };
    return page as unknown as Page<TaskResponse>;
  });
}

const shown = (queryClient: QueryClient) =>
  queryClient
    .getQueryData<ColumnTasks>(columnQuery(queryClient, column).queryKey)!
    .items.map((task) => task.number);

/** The numbers from `first` to `last`. */
const numbersFrom = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, i) => first + i);

afterEach(() => {
  vi.restoreAllMocks();
});

test('a column first loads its first 30 tasks, in one request', async () => {
  const served = serveColumn();
  const queryClient = new QueryClient();
  await queryClient.fetchQuery(columnQuery(queryClient, column));
  expect(served).toHaveBeenCalledTimes(1);
  expect(served).toHaveBeenLastCalledWith(column, null, 30);
  expect(shown(queryClient)).toEqual(numbersFrom(1, 30));
});

test('Carregar mais adds the next 20', async () => {
  const served = serveColumn();
  const queryClient = new QueryClient();
  await queryClient.fetchQuery(columnQuery(queryClient, column));
  await loadNextColumnPage(queryClient, column);
  expect(served).toHaveBeenLastCalledWith(column, '30', 20);
  expect(shown(queryClient)).toEqual(numbersFrom(1, 50));
});

test('a reload (a live event) brings back what was shown, and no more', async () => {
  const served = serveColumn();
  const queryClient = new QueryClient();
  const query = columnQuery(queryClient, column);
  await queryClient.fetchQuery(query);
  await loadNextColumnPage(queryClient, column);
  served.mockClear();

  await queryClient.refetchQueries({ queryKey: query.queryKey });
  expect(shown(queryClient)).toEqual(numbersFrom(1, 50));
  expect(served).toHaveBeenCalledTimes(2);
});

test('the last page leaves nothing more to load', async () => {
  const served = serveColumn();
  const queryClient = new QueryClient();
  await queryClient.fetchQuery(columnQuery(queryClient, column));
  for (let page = 0; page < 5; page++) await loadNextColumnPage(queryClient, column);
  expect(shown(queryClient)).toHaveLength(COLUMN_SIZE);
  // 30, then 20, 20 and the last 5.
  expect(served).toHaveBeenCalledTimes(4);
});

/** A column's query as a QueriesObserver takes it (its options are typed for one query). */
function observed(queryClient: QueryClient, key: ColumnKey) {
  return columnQuery(queryClient, key) as unknown as QueryObserverOptions;
}

// Regression: typing in "Buscar em" emptied the column until the results came, which unmounted
// its cards, and with them an open ⋯ menu or a "Criar a partir desta" dialog of one of them.
test('a new search keeps the column’s list on screen until its results come', async () => {
  serveColumn();
  const queryClient = new QueryClient();
  // The board reads its columns through useQueries, which is this observer.
  const board = new QueriesObserver(queryClient, [observed(queryClient, column)]);
  const unsubscribe = board.subscribe(() => {});
  const shownByBoard = () => board.getCurrentResult()[0]?.data as ColumnTasks | undefined;
  await vi.waitFor(() => expect(shownByBoard()?.items).toHaveLength(30));
  const before = shownByBoard();

  let answer: (page: Page<TaskResponse>) => void = () => {};
  vi.spyOn(api, 'columnPage').mockImplementation(
    () => new Promise((resolve) => (answer = resolve)),
  );
  const searching = { ...column, filters: { search: '2' } };
  board.setQueries([observed(queryClient, searching)]);
  expect(shownByBoard()).toBe(before);

  answer({ items: [{ number: 2 }], nextCursor: null } as unknown as Page<TaskResponse>);
  await vi.waitFor(() => expect(shownByBoard()?.items.map((task) => task.number)).toEqual([2]));
  unsubscribe();
});
