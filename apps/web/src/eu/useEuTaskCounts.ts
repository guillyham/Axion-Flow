// Eu's badges and overdue total are SQL counts, independent of the pages shown in its lists.
import { dateRangeParam } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import { windowRange } from '../board/filters.js';
import { euKeys } from './queries.js';

export function useEuTaskCounts(personId: string, today: string) {
  return useQuery({
    queryKey: [...euKeys.tasks, 'counts', personId, today],
    queryFn: async () => {
      const [mine, created, follow, late] = await Promise.all([
        api.taskCount({ assignedTo: personId, stageKind: 'open' }),
        api.taskCount({ createdBy: personId, stageKind: 'open' }),
        api.taskCount({ followedBy: personId, stageKind: 'open' }),
        api.taskCount({
          assignedTo: personId,
          stageKind: 'open',
          due: dateRangeParam(windowRange('overdue', new Date())),
        }),
      ]);
      return { mine, created, follow, late };
    },
  });
}
