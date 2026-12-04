// The app's one TanStack Query cache, and how long what it holds counts as fresh.
//
// Live events keep the cache up to date: every change the person may see marks the queries it
// touches stale (live/eventKeys.ts), and those on screen reload at once. So a screen opened again
// (board → task → back) reads from the cache instead of asking the server for everything again;
// on a 4-core server under a crowd, every request the browser does not make is capacity regained
// (the 2026-12-03 scale simulation).
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from './api.js';

/**
 * How long an answer counts as fresh when no live event has marked it stale. A bound rather than
 * forever, for the few answers no event covers (search results a moment before the index caught
 * up, reports): a screen opened after this long asks again.
 */
export const FRESH_FOR_MS = 5 * 60_000;

export function createAppQueryClient(onError: (error: unknown) => void): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        staleTime: FRESH_FOR_MS,
        // Live events keep the board fresh; no refetch on every focus.
        refetchOnWindowFocus: false,
        // Back online, only answers older than FRESH_FOR_MS reload here. Whatever changed while
        // the connection was down, the live socket reloads when it subscribes again
        // (live/liveRefresher.ts `subscribed`), for every query, however fresh.
        refetchOnReconnect: true,
        // 4xx answers are final (not found, not logged in); retry the rest twice.
        retry: (count, error) =>
          !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
      },
    },
  });
}
