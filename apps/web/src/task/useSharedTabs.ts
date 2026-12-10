// The web app's side of Compartilhar (owner request 2026-12-09).
// - A `shared` notification heard live puts the task among the person's tabs at once, glowing,
//   and plays the arrival highlight so the eye finds it.
// - A share `/auth/me` lists whose tab is missing (a window that had not heard of it saved over
//   it) gets its tab back, once per share: a tab the person then closes stays closed.
// - Showing the task anywhere (its tab, a task window, a mini window) marks the share opened
//   (`POST /tasks/:number/shares/opened`), and the glow ends.
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { api, type Me } from '../api.js';
import { announceTabArrival } from '../components/tabArrival.js';
import { onNotification } from '../live/socket.js';
import { usePreferences } from '../preferences.js';
import { keys, meQuery } from '../queries.js';
import {
  sharedTabOf,
  waitingTabs,
  withLiveShare,
  withoutSharedTabs,
  withSharedTab,
} from './sharedTabs.js';

/** Ends the glow of those tabs that still have it; resolves once the server has heard. */
export async function markSharesOpened(
  queryClient: QueryClient,
  taskNumbers: readonly number[],
): Promise<void> {
  const cached = queryClient.getQueryData<Me>(keys.me);
  const waiting = taskNumbers.filter((number) => sharedTabOf(cached, number) !== null);
  if (waiting.length === 0) return;
  queryClient.setQueryData<Me>(keys.me, (current) =>
    current ? withoutSharedTabs(current, waiting) : current,
  );
  await Promise.allSettled(waiting.map((number) => api.markShareOpened(number)));
}

/** For a screen showing task `taskNumber` (null: none yet): its share, if any, is opened. */
export function useMarkShareOpened(taskNumber: number | null) {
  const queryClient = useQueryClient();
  const me = useQuery(meQuery);
  const isWaiting = taskNumber !== null && sharedTabOf(me.data, taskNumber) !== null;
  useEffect(() => {
    if (isWaiting && taskNumber !== null) void markSharesOpened(queryClient, [taskNumber]);
  }, [isWaiting, taskNumber, queryClient]);
}

/** Mounted once, by the tab strip. */
export function useSharedTabs() {
  const queryClient = useQueryClient();
  const me = useQuery(meQuery);
  const { update } = usePreferences();
  /** The shares (task and time) whose tab was already placed in this page. */
  const placed = useRef(new Set<string>());

  useEffect(
    () =>
      onNotification((notification) => {
        if (notification.kind !== 'shared') return;
        queryClient.setQueryData<Me>(keys.me, (current) =>
          current ? withLiveShare(current, notification) : current,
        );
        announceTabArrival(notification.task.number);
      }),
    [queryClient],
  );

  useEffect(() => {
    const current = queryClient.getQueryData<Me>(keys.me);
    if (!current) return;
    let tabs = current.preferences.taskTabs;
    const waiting = waitingTabs(current);
    for (const shared of current.sharedTabs ?? []) {
      const key = `${shared.taskNumber} ${shared.sharedAt}`;
      if (placed.current.has(key)) continue;
      placed.current.add(key);
      tabs = withSharedTab(tabs, shared.taskNumber, waiting);
    }
    if (tabs.join() !== current.preferences.taskTabs.join()) update({ taskTabs: tabs });
  }, [me.data?.sharedTabs, queryClient, update]);

  const markOpened = useCallback(
    (taskNumbers: readonly number[]) => markSharesOpened(queryClient, taskNumbers),
    [queryClient],
  );
  const sharedOf = (taskNumber: number) => sharedTabOf(me.data, taskNumber);
  return { sharedOf, markOpened };
}
