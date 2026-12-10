// Per-person preferences in the web app (plan: front end slice 1, Task 3). They live inside the
// `meQuery` cache entry (`GET /auth/me` answers them), so a change is shown at once by writing
// it there, then saved with `PATCH /me/preferences`: debounced so clicking through tabs does not
// write an event per click, at once for the theme. A failed save refetches `me`: the server wins.
// What is still waiting is sent when the page goes away (`flushWhenPageHides`), so a reload right
// after opening a tab does not lose it.
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { MAX_TASK_TABS, normalisePreferences, type UserPreferences } from '@rr/shared';
import { api, type Me } from './api.js';
import { keys, meQuery } from './queries.js';

/** How long changes wait, merged, before one save. */
export const SAVE_DELAY_MS = 800;

const DEFAULT_PREFERENCES: UserPreferences = normalisePreferences(undefined);

/**
 * `n` added at the end when not open yet. At `MAX_TASK_TABS` the leftmost tab goes that is not
 * `active` and not a shared tab still `waiting` to be opened (task/sharedTabs.ts `waitingTabs`);
 * with only those left, the leftmost that is not `active`.
 */
export function openTaskTab(
  tabs: number[],
  n: number,
  active: number | null,
  waiting: ReadonlySet<number> = new Set(),
): number[] {
  if (tabs.includes(n)) return tabs;
  let kept = tabs;
  if (tabs.length >= MAX_TASK_TABS) {
    const ordinary = tabs.findIndex((tab) => tab !== active && !waiting.has(tab));
    const drop = ordinary !== -1 ? ordinary : tabs.findIndex((tab) => tab !== active);
    kept = tabs.filter((_, i) => i !== drop);
  }
  return [...kept, n].slice(-MAX_TASK_TABS);
}

export function closeTaskTab(tabs: number[], n: number): number[] {
  return tabs.filter((tab) => tab !== n);
}

/** The tab to show after closing `closing`: its right neighbour, else its left, else `null` (the board). */
export function nextAfterClose(tabs: number[], closing: number): number | null {
  const i = tabs.indexOf(closing);
  if (i === -1) return null;
  return tabs[i + 1] ?? tabs[i - 1] ?? null;
}

export type UpdatePreferencesOptions = { immediate?: boolean };

export type PreferencesSaver = {
  update(changes: Partial<UserPreferences>, opts?: UpdatePreferencesOptions): void;
  /** Sends what is pending now, in a request that outlives the page (it is about to go away). */
  flush(): void;
};

/** The optimistic, debounced writer for one `QueryClient`. `usePreferences` shares one per client. */
export function createPreferencesSaver(queryClient: QueryClient): PreferencesSaver {
  let pending: Partial<UserPreferences> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSent = 0;

  const send = (keepalive = false) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (pending === null) return;
    const changes = pending;
    pending = null;
    const id = ++lastSent;
    api.updatePreferences(changes, { keepalive }).then(
      (stored) => {
        // Only the answer to the newest save, with nothing newer waiting, may replace the cache.
        if (id !== lastSent || pending !== null) return;
        queryClient.setQueryData<Me>(keys.me, (me) => me && { ...me, preferences: stored });
      },
      () => {
        void queryClient.invalidateQueries({ queryKey: keys.me });
      },
    );
  };

  return {
    update(changes, opts) {
      queryClient.setQueryData<Me>(
        keys.me,
        (me) => me && { ...me, preferences: { ...me.preferences, ...changes } },
      );
      pending = { ...pending, ...changes };
      if (opts?.immediate) {
        send();
        return;
      }
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(send, SAVE_DELAY_MS);
    },
    flush: () => send(true),
  };
}

/**
 * Sends what `saver` still holds when the page goes away: `pagehide` (reload, close, navigate
 * away) and `visibilitychange` to hidden (the last event a mobile browser is sure to fire before
 * it may kill the page). Returns the function that stops listening.
 */
export function flushWhenPageHides(
  saver: PreferencesSaver,
  page: EventTarget,
  isHidden: () => boolean,
): () => void {
  const onPageHide = () => saver.flush();
  const onVisibilityChange = () => {
    if (isHidden()) saver.flush();
  };
  page.addEventListener('pagehide', onPageHide);
  page.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    page.removeEventListener('pagehide', onPageHide);
    page.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

const savers = new WeakMap<QueryClient, PreferencesSaver>();

function saverFor(queryClient: QueryClient): PreferencesSaver {
  let saver = savers.get(queryClient);
  if (!saver) {
    saver = createPreferencesSaver(queryClient);
    savers.set(queryClient, saver);
    // One saver per client for the life of the page, so it listens for as long.
    flushWhenPageHides(saver, window, () => document.visibilityState === 'hidden');
  }
  return saver;
}

/** The signed-in person's preferences (defaults until `me` is loaded) and the way to change them. */
export function usePreferences(): {
  preferences: UserPreferences;
  update(changes: Partial<UserPreferences>, opts?: UpdatePreferencesOptions): void;
} {
  const queryClient = useQueryClient();
  const { data } = useQuery(meQuery);
  return {
    preferences: data?.preferences ?? DEFAULT_PREFERENCES,
    update: saverFor(queryClient).update,
  };
}
