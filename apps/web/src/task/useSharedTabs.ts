// The tab strip's side of Compartilhar (owner request 2026-12-09). A `shared` notification heard
// live puts the task among the person's tabs at once, glowing, and plays the arrival highlight
// so the eye finds it. Opening the tab, or closing it, tells the server first
// (`POST /tasks/:number/shares/opened`): the server keeps an unopened shared tab in the stored
// tabs, so a close saved before that would bring it back.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import { api, type Me } from '../api.js';
import { announceTabArrival } from '../components/tabArrival.js';
import { onNotification } from '../live/socket.js';
import { keys, meQuery } from '../queries.js';
import { sharedTabOf, withLiveShare, withoutSharedTabs } from './sharedTabs.js';

export function useSharedTabs() {
  const queryClient = useQueryClient();
  const me = useQuery(meQuery);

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

  /** Ends the glow of those tabs that still have it; resolves once the server has it. */
  const markOpened = useCallback(
    async (taskNumbers: readonly number[]) => {
      const cached = queryClient.getQueryData<Me>(keys.me);
      const waiting = taskNumbers.filter((number) => sharedTabOf(cached, number) !== null);
      if (waiting.length === 0) return;
      queryClient.setQueryData<Me>(keys.me, (current) =>
        current ? withoutSharedTabs(current, waiting) : current,
      );
      await Promise.allSettled(waiting.map((number) => api.markShareOpened(number)));
    },
    [queryClient],
  );

  const sharedOf = (taskNumber: number) => sharedTabOf(me.data, taskNumber);
  return { sharedOf, markOpened };
}
