// Reading the boards again when the person may have gained or lost one (Acesso: a team ticked or
// unticked, someone added or taken off, a team's people changed, a task followed or unfollowed). The server pushes
// `access_changed` on the live socket (apps/api/src/realtime/access-changes.ts), so a board
// appears in Quadros and the switcher at once, and an open board that was lost turns into "not
// found" on its next read.
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { euKeys } from '../eu/queries.js';
import { onAccessChanged } from '../live/socket.js';
import { keys } from '../queries.js';

/** Everything whose contents depend on which boards and tasks the person sees. */
export async function refreshBoardAccess(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: keys.boards }),
    queryClient.invalidateQueries({ queryKey: keys.boardFavourites }),
    queryClient.invalidateQueries({ queryKey: ['board'] }),
    queryClient.invalidateQueries({ queryKey: keys.tasks }),
    queryClient.invalidateQueries({ queryKey: keys.teamOverview }),
    queryClient.invalidateQueries({ queryKey: keys.capacity }),
    // Eu's lists: a task followed or no longer followed joins or leaves Que sigo.
    queryClient.invalidateQueries({ queryKey: euKeys.tasks }),
  ]);
}

/**
 * While mounted (the live connection, live/LiveConnection.tsx, on every signed-in screen): reads
 * the boards again whenever the server says the person's access changed.
 */
export function useAccessChangedRefresh(): void {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      onAccessChanged(() => {
        refreshBoardAccess(queryClient).catch(() => undefined);
      }),
    [queryClient],
  );
}
