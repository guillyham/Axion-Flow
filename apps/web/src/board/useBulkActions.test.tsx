// @vitest-environment happy-dom
// After a bulk action the board's cards reload at once; every open task screen does not. Each task
// the action changed sends its own live event, which reloads that task's screen (live/eventKeys.ts),
// so asking for every task in the cache as well cost one request per open task tab and part.
import type { BulkTaskResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';
import { useBulkActions } from './useBulkActions.js';

vi.mock('../components/FollowupPrompt.js', () => ({ useOfferFollowups: () => () => {} }));

const BOARD = 'board-1';
let root: Root | undefined;
let bulk: ReturnType<typeof useBulkActions> | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
});

function BulkBar() {
  bulk = useBulkActions(BOARD, () => {});
  return null;
}

async function onScreen(queryClient: QueryClient, queryKey: readonly unknown[]) {
  const queryFn = vi.fn(async () => ({}));
  new QueryObserver(queryClient, { queryKey, queryFn }).subscribe(() => {});
  await act(async () => {});
  queryFn.mockClear();
  return queryFn;
}

const nothingRefused = { refused: [], nextFollowups: [] } as unknown as BulkTaskResponse;

test('a bulk action reloads the board’s cards, and leaves open task screens to their own events', async () => {
  const queryClient = new QueryClient();
  const columnRequests = await onScreen(queryClient, keys.column(BOARD, 'doing', 'position', {}));
  const taskTabRequests = await onScreen(queryClient, keys.task(7));
  root = createRoot(document.createElement('div'));
  act(() =>
    root!.render(
      <QueryClientProvider client={queryClient}>
        <BulkBar />
      </QueryClientProvider>,
    ),
  );

  act(() => bulk!.start('move', [7, 8]));
  await act(async () => bulk!.done(nothingRefused));

  expect(columnRequests).toHaveBeenCalledTimes(1);
  expect(taskTabRequests).not.toHaveBeenCalled();
});

test('the echoes of a bulk action do not reload the board’s cards a second time', async () => {
  const queryClient = new QueryClient();
  root = createRoot(document.createElement('div'));
  act(() =>
    root!.render(
      <QueryClientProvider client={queryClient}>
        <BulkBar />
      </QueryClientProvider>,
    ),
  );

  act(() => bulk!.start('move', [7, 8]));
  await act(async () => bulk!.done(nothingRefused));

  const echo = {
    id: 'e1',
    type: 'task.moved',
    entityType: 'task',
    entityId: 't8',
    payload: {},
    occurredAt: '2026-12-03T12:00:00.000Z',
    actor: { kind: 'user', id: 'user-ana' },
    subject: { taskNumber: 8, boardIds: [BOARD] },
  };
  expect(ownWrites.appliedFor(echo, 'user-ana')).toContainEqual({
    queryKey: keys.boardTasks(BOARD),
  });
});
