// Reloading what live events made stale, as few times as possible:
// - Events that come together (a bulk action sends one per task) are gathered for a moment and
//   reload each query once, not once per event.
// - What the person's own write already put in the cache is left alone when its echo arrives
//   (ownWrites.ts says what that is).
// - While a card or a column is dragged on the board, reloads wait for the drop, so someone else's
//   change does not move the board under the person's hand (routes/board.tsx holds it).
import { matchQuery, type Query, type QueryClient, type QueryFilters } from '@tanstack/react-query';
import { keys } from '../queries.js';

/** How long events are gathered before they reload anything: short enough to feel live. */
export const COALESCE_MS = 150;

export type RefreshOptions = {
  /** Queries the person's own write already brought up to date: this refresh skips them. */
  alreadyApplied?: readonly QueryFilters[];
};

export type LiveRefresher = {
  /** Reloads the queries a moment from now, together with the events around it. */
  refresh(filters: readonly QueryFilters[], options?: RefreshOptions): void;
  /** The socket (re)subscribed: reloads what may have changed while nobody listened. */
  subscribed(): void;
  /** Holds every reload until the returned function is called. */
  hold(): () => void;
};

/** One event's reload: the queries it reaches, less those already up to date. */
type PendingRefresh = { filters: readonly QueryFilters[]; alreadyApplied: readonly QueryFilters[] };

/**
 * Everything but `/auth/me`: that one is never refetched, since the cache holds preference changes
 * still to be saved (see `meQuery`). The person's favourite boards sit under it and do reload.
 */
const isNotMe = (query: Query) =>
  query.queryKey[0] !== keys.me[0] || query.queryKey[1] === keys.boardFavourites[1];

function reaches(pending: PendingRefresh, query: Query): boolean {
  if (!pending.filters.some((filter) => matchQuery(filter, query))) return false;
  return !pending.alreadyApplied.some((filter) => matchQuery(filter, query));
}

export function createLiveRefresher(queryClient: QueryClient): LiveRefresher {
  // What was read before this connection began, no socket was listening for.
  const connectionBeganAt = Date.now();
  let hasSubscribed = false;
  let holds = 0;
  let pending: PendingRefresh[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    timer = null;
    if (holds > 0 || pending.length === 0) return;
    const refreshes = pending;
    pending = [];
    void queryClient.invalidateQueries({
      predicate: (query) => refreshes.some((each) => reaches(each, query)),
    });
  };

  const refresh = (filters: readonly QueryFilters[], options: RefreshOptions = {}) => {
    if (filters.length === 0) return;
    pending.push({ filters, alreadyApplied: options.alreadyApplied ?? [] });
    timer ??= setTimeout(flush, COALESCE_MS);
  };

  return {
    refresh,
    subscribed() {
      // The first time, the screens are still reading what they show, after the connection began:
      // reading it again would ask for everything twice. Only older answers may have missed a change.
      const isFirst = !hasSubscribed;
      hasSubscribed = true;
      refresh([
        {
          predicate: (query) =>
            isNotMe(query) &&
            (!isFirst ||
              (query.state.dataUpdatedAt > 0 && query.state.dataUpdatedAt < connectionBeganAt)),
        },
      ]);
    },
    hold() {
      holds += 1;
      let isReleased = false;
      return () => {
        if (isReleased) return;
        isReleased = true;
        holds -= 1;
        if (holds === 0 && timer === null) flush();
      };
    },
  };
}
