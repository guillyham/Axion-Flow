// Live events keep the cache fresh, so opening a screen again (board → task → back) reads from the
// cache instead of asking the server for everything again.
import { QueryObserver, type QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createAppQueryClient, FRESH_FOR_MS } from './queryClient.js';
import { keys } from './queries.js';

let queryClient: QueryClient;
beforeEach(() => {
  vi.useFakeTimers();
  queryClient = createAppQueryClient(() => {});
});
afterEach(() => {
  queryClient.clear();
  vi.useRealTimers();
});

/** Shows a screen that reads `queryKey` until the returned function closes it. */
async function showScreen(queryFn: () => Promise<unknown>) {
  const stop = new QueryObserver(queryClient, { queryKey: keys.boards, queryFn }).subscribe(
    () => {},
  );
  await vi.advanceTimersByTimeAsync(0);
  return stop;
}

test('a screen opened again reads what live events keep fresh, without asking again', async () => {
  const boardsRequests = vi.fn(async () => []);
  const closeBoards = await showScreen(boardsRequests);
  closeBoards();

  await vi.advanceTimersByTimeAsync(60_000);
  await showScreen(boardsRequests);

  expect(boardsRequests).toHaveBeenCalledTimes(1);
});

test('a screen opened again after a live event made its data stale asks again', async () => {
  const boardsRequests = vi.fn(async () => []);
  const closeBoards = await showScreen(boardsRequests);
  closeBoards();

  await queryClient.invalidateQueries({ queryKey: keys.boards });
  await showScreen(boardsRequests);

  expect(boardsRequests).toHaveBeenCalledTimes(2);
});

test('data nothing has refreshed for a long while is asked for again', async () => {
  const boardsRequests = vi.fn(async () => []);
  const closeBoards = await showScreen(boardsRequests);
  closeBoards();

  await vi.advanceTimersByTimeAsync(FRESH_FOR_MS + 1);
  await showScreen(boardsRequests);

  expect(boardsRequests).toHaveBeenCalledTimes(2);
});
