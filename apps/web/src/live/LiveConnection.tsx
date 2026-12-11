// The signed-in app's one live socket, open on every screen for as long as someone is signed in.
// It listens to the `company` topic (apps/api/src/realtime/company-topic.ts): every change the
// person may see, whoever made it, reloads the queries eventKeys.ts names for it, so no screen
// needs a refresh. The echo of the person's own write skips what the write already put in the
// cache (ownWrites.ts). When the socket subscribes again after a disconnect, everything on screen
// is read again: the server replays nothing, so a change made meanwhile is not missed. The first
// subscription reads again only what was read before the connection began (liveRefresher.ts).
// The same socket brings notifications, permission changes and access changes (socket.ts).
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useAccessChangedRefresh } from '../board-list/accessRefresh.js';
import { usePermissionsChangedRefresh } from '../permissions/refresh.js';
import { meQuery } from '../queries.js';
import { queriesToRefresh } from './eventKeys.js';
import { createLiveRefresher } from './liveRefresher.js';
import { ownWrites } from './ownWrites.js';
import { useLive, type LiveEvent, type LiveStatus } from './socket.js';

export const COMPANY_TOPIC = 'company';

type LiveConnection = {
  status: LiveStatus;
  /** Holds every live reload until the returned function is called (a drag on the board). */
  hold(): () => void;
};

const LiveConnectionContext = createContext<LiveConnection>({
  status: 'connecting',
  hold: () => () => {},
});

export function LiveConnectionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const refresher = useMemo(() => createLiveRefresher(queryClient), [queryClient]);

  const onEvent = useCallback(
    (event: LiveEvent | null) => {
      if (event === null) {
        refresher.subscribed();
        return;
      }
      const me = queryClient.getQueryData(meQuery.queryKey);
      refresher.refresh(queriesToRefresh(event, me?.profile), {
        alreadyApplied: ownWrites.appliedFor(event, me?.id ?? null),
      });
    },
    [queryClient, refresher],
  );
  const onUnauthenticated = useCallback(() => {
    queryClient.clear();
    void navigate({ to: '/login' });
  }, [queryClient, navigate]);

  const status = useLive(COMPANY_TOPIC, onEvent, onUnauthenticated);
  useAccessChangedRefresh();
  usePermissionsChangedRefresh();

  const connection = useMemo(() => ({ status, hold: refresher.hold }), [status, refresher]);
  return (
    <LiveConnectionContext.Provider value={connection}>{children}</LiveConnectionContext.Provider>
  );
}

/** The live socket's state and its hold; a default that does nothing outside the provider. */
export function useLiveConnection(): LiveConnection {
  return useContext(LiveConnectionContext);
}
