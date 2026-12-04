import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '../queries.js';
import { COALESCE_MS, createLiveRefresher } from './liveRefresher.js';

function cacheWith(...queryKeys: (readonly unknown[])[]): QueryClient {
  const queryClient = new QueryClient();
  for (const queryKey of queryKeys) queryClient.setQueryData(queryKey, 1);
  return queryClient;
}

const isStale = (queryClient: QueryClient, queryKey: readonly unknown[]) =>
  queryClient.getQueryState(queryKey)?.isInvalidated ?? false;

/** A query on screen whose `queryFn` counts how often it is asked for; returns that count. */
async function onScreen(queryClient: QueryClient, queryKey: readonly unknown[]) {
  const queryFn = vi.fn(async () => 1);
  new QueryObserver(queryClient, { queryKey, queryFn }).subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  queryFn.mockClear();
  return queryFn;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('live refresher', () => {
  it('reloads a moment after an event, once the burst it belongs to is over', () => {
    const queryClient = cacheWith(keys.boards);
    createLiveRefresher(queryClient).refresh([{ queryKey: keys.boards }]);
    expect(isStale(queryClient, keys.boards)).toBe(false);

    vi.advanceTimersByTime(COALESCE_MS);

    expect(isStale(queryClient, keys.boards)).toBe(true);
  });

  it('a burst of events (a bulk action) reloads each query once, not once per event', async () => {
    const queryClient = new QueryClient();
    const columnRequests = await onScreen(queryClient, keys.boardTasks('b1'));
    const refresher = createLiveRefresher(queryClient);

    for (let event = 0; event < 50; event += 1) {
      refresher.refresh([{ queryKey: keys.boardTasks('b1') }]);
    }
    await vi.advanceTimersByTimeAsync(COALESCE_MS);

    expect(columnRequests).toHaveBeenCalledTimes(1);
  });

  it('waits for the last hold to be released (a drag on the board)', () => {
    const queryClient = cacheWith(keys.boards);
    const refresher = createLiveRefresher(queryClient);
    const releaseDrag = refresher.hold();
    const releaseOther = refresher.hold();
    refresher.refresh([{ queryKey: keys.boards }]);
    vi.advanceTimersByTime(COALESCE_MS);
    releaseDrag();
    releaseDrag();
    vi.advanceTimersByTime(COALESCE_MS);
    expect(isStale(queryClient, keys.boards)).toBe(false);
    releaseOther();
    expect(isStale(queryClient, keys.boards)).toBe(true);
  });

  it('leaves alone what the person’s own write already put in the cache', () => {
    const queryClient = cacheWith(keys.task(3), keys.taskLog(3));
    createLiveRefresher(queryClient).refresh([{ queryKey: keys.task(3) }], {
      alreadyApplied: [{ queryKey: keys.task(3), exact: true }],
    });
    vi.advanceTimersByTime(COALESCE_MS);
    expect(isStale(queryClient, keys.task(3))).toBe(false);
    expect(isStale(queryClient, keys.taskLog(3))).toBe(true);
  });

  it('what one event leaves alone, another in the same burst may still reload', () => {
    const queryClient = cacheWith(keys.task(3));
    const refresher = createLiveRefresher(queryClient);
    refresher.refresh([{ queryKey: keys.task(3) }], {
      alreadyApplied: [{ queryKey: keys.task(3) }],
    });
    refresher.refresh([{ queryKey: keys.task(3) }]);
    vi.advanceTimersByTime(COALESCE_MS);
    expect(isStale(queryClient, keys.task(3))).toBe(true);
  });
});

describe('when the socket subscribes', () => {
  it('the first time, reloads nothing the screens read since this connection began', () => {
    const queryClient = new QueryClient();
    const refresher = createLiveRefresher(queryClient);
    queryClient.setQueryData(keys.boards, 1);
    queryClient.setQueryData(keys.task(3), 1);

    refresher.subscribed();
    vi.advanceTimersByTime(COALESCE_MS);

    expect(isStale(queryClient, keys.boards)).toBe(false);
    expect(isStale(queryClient, keys.task(3))).toBe(false);
  });

  it('the first time, reloads what was read before this connection began (nobody listened then)', () => {
    const queryClient = cacheWith(keys.teams);
    vi.advanceTimersByTime(1);
    const refresher = createLiveRefresher(queryClient);

    refresher.subscribed();
    vi.advanceTimersByTime(COALESCE_MS);

    expect(isStale(queryClient, keys.teams)).toBe(true);
  });

  it('again after a disconnect, reloads everything but /auth/me, favourites included', () => {
    const queryClient = new QueryClient();
    const refresher = createLiveRefresher(queryClient);
    refresher.subscribed();
    for (const queryKey of [keys.me, keys.boardFavourites, keys.task(3), keys.teams]) {
      queryClient.setQueryData(queryKey, 1);
    }

    refresher.subscribed();
    vi.advanceTimersByTime(COALESCE_MS);

    expect(isStale(queryClient, keys.me)).toBe(false);
    expect(isStale(queryClient, keys.boardFavourites)).toBe(true);
    expect(isStale(queryClient, keys.task(3))).toBe(true);
    expect(isStale(queryClient, keys.teams)).toBe(true);
  });
});
