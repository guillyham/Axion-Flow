// The list of people assigned to a task, as the task screen changes it. The API takes the whole
// list on every change (`assigneeIds` in `PATCH /tasks/:number`), in order.
import type { UserResponse } from '@rr/shared';

/** `id` added after the people already assigned; the same list when already there. */
export function withAssignee(ids: readonly string[], id: string): readonly string[] {
  return ids.includes(id) ? ids : [...ids, id];
}

export function withoutAssignee(ids: readonly string[], id: string): string[] {
  return ids.filter((assigned) => assigned !== id);
}

/**
 * Who the picker offers: the active people who see the board (`GET /boards/:id/people`: its
 * admins, its people list and the people of its teams, the list the server checks against), plus
 * anyone already assigned (so they can be taken off), in the order of `users`.
 */
export function assignablePeople(
  users: readonly UserResponse[],
  seeingIds: readonly string[],
  assignedIds: readonly string[],
): UserResponse[] {
  const members = new Set(seeingIds);
  const assigned = new Set(assignedIds);
  return users.filter((user) => assigned.has(user.id) || (user.isActive && members.has(user.id)));
}
