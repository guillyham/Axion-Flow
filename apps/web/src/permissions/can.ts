// What the signed-in person may do (spec §23), as the server already worked it out: the switches
// of their permission profile come with `/auth/me`, and a board's own switches (theirs from the
// profile, or as its admin) come with the board as `allowedBoardActions`. The server checks every
// action itself (apps/api/src/commands/permissions.ts); this only hides or disables what it would
// refuse, so nobody is offered a button that answers 403.
import type { BoardDetailResponse, PermissionKey } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import type { Me } from '../api.js';
import { meQuery } from '../queries.js';

/** A switch the board admins of a board have there, whatever their profile says. */
export type BoardPermission = NonNullable<BoardDetailResponse['allowedBoardActions']>[number];

export function can(me: Me, permission: PermissionKey): boolean {
  return me.profile.permissions.includes(permission);
}

/** True when any of `permissions` is on. */
export function canAny(me: Me, permissions: readonly PermissionKey[]): boolean {
  return permissions.some((permission) => can(me, permission));
}

/** On this board: from the person's profile, or as one of the board's admins. */
export function canOnBoard(board: BoardDetailResponse, permission: BoardPermission): boolean {
  return board.allowedBoardActions?.includes(permission) ?? false;
}

/** `can` for the signed-in person; false while `/auth/me` is still loading. */
export function useCan(permission: PermissionKey): boolean {
  const me = useQuery(meQuery);
  return me.data !== undefined && can(me.data, permission);
}
