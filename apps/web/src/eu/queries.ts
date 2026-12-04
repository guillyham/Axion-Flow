// Board details and team choices shared by Eu's paged task lists and time controls.
// Task pages and badge counts live in usePagedTasks.ts and useEuTaskCounts.ts.
import type { BoardDetailResponse } from '@rr/shared';
import { queryOptions, useQueries } from '@tanstack/react-query';
import { api } from '../api.js';
import { boardQuery } from '../queries.js';

export const euKeys = {
  /** The prefix of every task list Eu reads. */
  tasks: ['eu', 'tasks'] as const,
  /** The person's own order of their tasks (myPriorities.ts). */
  priorities: ['eu', 'priorities'] as const,
  teams: ['teams'] as const,
};

export const teamsQuery = queryOptions({
  queryKey: euKeys.teams,
  queryFn: api.teams,
});

/** The details (stages) of each board in `boardIds`, by board id, as they arrive. */
export function useBoardDetails(
  boardIds: readonly string[],
): ReadonlyMap<string, BoardDetailResponse> {
  return useQueries({
    queries: boardIds.map((id) => boardQuery(id)),
    combine: (results) => {
      const boards = new Map<string, BoardDetailResponse>();
      for (const result of results) if (result.data) boards.set(result.data.id, result.data);
      return boards;
    },
  });
}
