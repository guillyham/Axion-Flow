// The person's own order of their tasks ("Tarefas para mim" › Por prioridade), kept by the server at /me/task-priorities. A drag shows at once in the cache and is saved
// behind it; a failed save puts the server's order back. Saves run one after another, so the last
// drag is the one that stays.
import { MAX_TASK_PRIORITIES, type MyTaskPrioritiesResponse } from '@rr/shared';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api.js';
import { euKeys } from './queries.js';

const NO_PRIORITIES: readonly number[] = [];
const SAVE_KEY = [...euKeys.priorities, 'save'] as const;

export const myPrioritiesQuery = queryOptions({
  queryKey: euKeys.priorities,
  queryFn: api.myTaskPriorities,
});

/**
 * The order to save after a drag. The list shows only the tasks loaded so far, so `dragged` holds
 * those; tasks the person placed before that are not loaded keep their relative order after them.
 * Cut at the most the server takes.
 */
export function orderAfterDrag(dragged: readonly number[], saved: readonly number[]): number[] {
  const draggedSet = new Set(dragged);
  const notLoaded = saved.filter((number) => !draggedSet.has(number));
  return [...dragged, ...notLoaded].slice(0, MAX_TASK_PRIORITIES);
}

/** The person's saved order, task numbers most important first. Empty while loading. */
export function useMyPriorities({ enabled = true }: { enabled?: boolean } = {}): readonly number[] {
  const query = useQuery({ ...myPrioritiesQuery, enabled });
  return query.data?.taskNumbers ?? NO_PRIORITIES;
}

/** Saves the order after a drag on the priority number (`dragged`: the rows as now shown). */
export function useSaveMyPriorities(): (dragged: readonly number[]) => void {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationKey: SAVE_KEY,
    // One at a time, in the order the drags happened.
    scope: { id: 'my-task-priorities' },
    mutationFn: ({ order }: { order: number[]; previous: MyTaskPrioritiesResponse | undefined }) =>
      api.saveMyTaskPriorities(order),
    onError: (_error, { previous }) => {
      queryClient.setQueryData(euKeys.priorities, previous);
    },
    // Read the stored order back once the last save is done: an earlier one's answer would undo
    // the drags still waiting.
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: SAVE_KEY }) > 1) return;
      return queryClient.invalidateQueries({ queryKey: euKeys.priorities });
    },
  });

  return (dragged) => {
    const previous = queryClient.getQueryData<MyTaskPrioritiesResponse>(euKeys.priorities);
    const order = orderAfterDrag(dragged, previous?.taskNumbers ?? NO_PRIORITIES);
    // A read still on its way would bring back the order from before the drag.
    void queryClient.cancelQueries({ queryKey: euKeys.priorities });
    // Set before the save starts, so the row lands where it was dropped without a flicker.
    queryClient.setQueryData<MyTaskPrioritiesResponse>(euKeys.priorities, { taskNumbers: order });
    save.mutate({ order, previous });
  };
}
