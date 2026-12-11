// What the signed-in person may do (spec §23), as the server already worked it out: the switches
// of their permission profile and how far each reaches come with `/auth/me`; what a reach comes to
// on one thing comes with that thing (a board's `allowedBoardActions`, a task's `canEdit` and
// `canDelete`, the `assignable` people of a board). The server checks every action itself
// (apps/api/src/commands/permissions.ts); this only hides or disables what it would refuse, so
// nobody is offered a button that answers 403.
import {
  can as canAt,
  canSomewhere,
  reachOf as reachOfHolder,
  type BoardAction,
  type BoardDetailResponse,
  type PermissionKey,
  type PermissionReach,
} from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import type { Me } from '../api.js';
import { meQuery } from '../queries.js';

/** Whether the switch is on, at whatever reach: may they do this anywhere at all? */
export function can(me: Me, permission: PermissionKey): boolean {
  return canSomewhere(me.profile, permission);
}

/** How far a switch that is on reaches; null when it is off or has no reaches. */
export function reachOf(me: Me, permission: PermissionKey): PermissionReach | null {
  return reachOfHolder(me.profile, permission);
}

/**
 * Whether a switch over people (`people.edit`, `people.deactivate`) reaches this person: at "sua
 * equipe", someone sharing a team with the signed-in person, or themselves, as the server reads it
 * (apps/api/src/commands/reach.ts).
 */
export function canOnPerson(
  me: Me,
  permission: PermissionKey,
  personId: string,
  teams: readonly { members: readonly { userId: string }[] }[],
): boolean {
  if (personId === me.id) return canAt(me.profile, permission, { relation: 'own' });
  const sharesATeam = teams.some(({ members }) => {
    const ids = members.map((member) => member.userId);
    return ids.includes(me.id) && ids.includes(personId);
  });
  return canAt(me.profile, permission, { relation: sharesATeam ? 'team' : 'other' });
}

/** True when any of `permissions` is on. */
export function canAny(me: Me, permissions: readonly PermissionKey[]): boolean {
  return permissions.some((permission) => can(me, permission));
}

/** On this board, opened or listed on Quadros: what the server says the profile gives there. */
export function canOnBoard(
  board: Pick<BoardDetailResponse, 'allowedBoardActions'>,
  permission: BoardAction,
): boolean {
  return board.allowedBoardActions?.includes(permission) ?? false;
}

/** `can` for the signed-in person; false while `/auth/me` is still loading. */
export function useCan(permission: PermissionKey): boolean {
  return useMay()(permission);
}

/**
 * Whether the signed-in person may do it whatever it is done to: a switch without reaches, or one
 * at "todas". For what touches everybody's at once. False while `/auth/me` is still loading.
 */
export function useCanEverywhere(permission: PermissionKey): boolean {
  const me = useQuery(meQuery).data;
  return me !== undefined && canAt(me.profile, permission);
}

/** `useCan` for a screen that asks about several permissions. */
export function useMay(): (permission: PermissionKey) => boolean {
  const me = useQuery(meQuery).data;
  return (permission) => me !== undefined && can(me, permission);
}
