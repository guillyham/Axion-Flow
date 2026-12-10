// Whom the signed-in person may assign on a board (Atribuir tarefas at its reach): the server marks
// them `assignable` in `GET /boards/:id/people`, and refuses anyone else. Every picker of people for
// a task (Alocados, a step's person, the new-task form, the bulk actions) asks here.
import type { BoardPeopleResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { reachOf } from '../permissions/can.js';
import { boardPeopleQuery, meQuery } from '../queries.js';

const NOBODY: readonly string[] = [];

function assignableIdsOf(people: BoardPeopleResponse): readonly string[] {
  return people.people.filter((person) => person.assignable).map((person) => person.id);
}

/** Those of `userIds` the person may assign; all of them when the board's people are unknown. */
export function assignableAmong(
  userIds: readonly string[],
  people: BoardPeopleResponse | undefined,
): string[] {
  if (people === undefined) return [...userIds];
  const assignable = new Set(assignableIdsOf(people));
  return userIds.filter((id) => assignable.has(id));
}

/** What Atribuir tarefas gives the signed-in person, whatever the board. */
export type AssignReach = 'none' | 'limited' | 'everyone';

/** 'none' while `/auth/me` is still loading. */
export function useAssignReach(): AssignReach {
  const me = useQuery(meQuery).data;
  const reach = me ? reachOf(me, 'tasks.assign') : null;
  if (reach === null) return 'none';
  return reach === 'all' ? 'everyone' : 'limited';
}

export type Assigning = {
  /** False: Atribuir tarefas is off, so nobody can be assigned or taken off. */
  mayAssign: boolean;
  /** Who may be added; nobody while the board's people are on their way. */
  assignableIds: readonly string[];
  /** Whether someone already there must stay: adding or taking them off would be refused. */
  isBeyondReach: (userId: string) => boolean;
};

/** `boardId` null: no board to ask about (none chosen, or one the person cannot open). */
export function useAssigning(boardId: string | null): Assigning {
  const reach = useAssignReach();
  const people = useQuery({
    ...boardPeopleQuery(boardId ?? ''),
    enabled: boardId !== null,
    select: assignableIdsOf,
  });
  const assignableIds = people.data ?? NOBODY;
  return {
    mayAssign: reach !== 'none',
    assignableIds,
    isBeyondReach: (userId) => reach !== 'everyone' && !assignableIds.includes(userId),
  };
}
