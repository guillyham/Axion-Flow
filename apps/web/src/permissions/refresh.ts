// Reading permissions again after they changed (spec §23: a profile change applies at once, with
// no new login). The server pushes `permissions_changed` on the live socket after any profile
// change or binding in the company (apps/api/src/realtime/relay.ts); this screen's own saves
// call the same refresh.
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, type Me } from '../api.js';
import { onPermissionsChanged } from '../live/socket.js';
import { keys } from '../queries.js';

/**
 * Puts the person's fresh profile into the cached `/auth/me`, and reads again what shows the
 * switches: the profiles, the boards, opened or listed (their `allowedBoardActions`), the tasks
 * (`canEdit`, `canDelete`) and the teams (`addingPeopleWidensOwnReach`). Only what the profile
 * decides is taken from the answer (the role, the profile and the setup account's alert): the cached
 * preferences may hold a change still waiting to be saved (see `meQuery`), which a plain refetch
 * would undo.
 */
export async function refreshOwnPermissions(queryClient: QueryClient): Promise<void> {
  const fresh = await api.me();
  const { role, profile, setupAccountExists } = fresh;
  queryClient.setQueryData<Me>(keys.me, (cached) =>
    cached === undefined ? cached : { ...cached, role, profile, setupAccountExists },
  );
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: keys.permissionProfiles }),
    queryClient.invalidateQueries({ queryKey: ['board'] }),
    queryClient.invalidateQueries({ queryKey: keys.boards }),
    queryClient.invalidateQueries({ queryKey: keys.tasks }),
    queryClient.invalidateQueries({ queryKey: keys.teams }),
    queryClient.invalidateQueries({ queryKey: keys.capacity }),
  ]);
}

/** While mounted, refreshes the person's permissions whenever the server says they changed. */
export function usePermissionsChangedRefresh(): void {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      onPermissionsChanged(() => {
        // A failed read leaves the old switches on screen; the server still checks every action.
        refreshOwnPermissions(queryClient).catch(() => undefined);
      }),
    [queryClient],
  );
}
