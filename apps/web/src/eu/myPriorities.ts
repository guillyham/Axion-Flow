// The person's own order of their tasks ("Tarefas para mim" › Por prioridade), kept by the server at /me/task-priorities. A drag shows at once in the cache and is saved
// behind it; a failed save puts the server's order back. Saves run one after another, so the last
// drag is the one that stays.
import { MAX_TASK_PRIORITIES, type MyTaskPrioritiesResponse } from '@rr/shared';
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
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
 *
 * The task whose play runs (`runningTaskNumber`) is shown first only while it runs; its place is
 * the one the person gave it, which only a drag of that task changes (owner, 2026-12-09: play and
 * pause never change the saved order). So a drag of the other rows keeps it at its saved index,
 * and leaves it out if it had none.
 */
export function orderAfterDrag(
  dragged: readonly number[],
  saved: readonly number[],
  runningTaskNumber: number | null = null,
): number[] {
  const draggedSet = new Set(dragged);
  const notLoaded = saved.filter((number) => !draggedSet.has(number));
  const order = [...dragged, ...notLoaded].filter((number) => number !== runningTaskNumber);
  const savedIndex = runningTaskNumber === null ? -1 : saved.indexOf(runningTaskNumber);
  if (savedIndex !== -1) order.splice(savedIndex, 0, runningTaskNumber!);
  return order.slice(0, MAX_TASK_PRIORITIES);
}

/**
 * Play with "Fica em primeiro" (`priorityOnPlay`, owner 2026-12-10): the server saves the played
 * task at the top of the person's order, as a drag would; this shows it there at once. The order
 * is read again once the play is answered, so a refused play puts it back.
 */
export function putFirstInShownPriorities(queryClient: QueryClient, taskNumber: number): void {
  void queryClient.cancelQueries({ queryKey: euKeys.priorities, exact: true });
  queryClient.setQueryData<MyTaskPrioritiesResponse>(euKeys.priorities, (saved) =>
    saved === undefined
      ? saved
      : {
          taskNumbers: [
            taskNumber,
            ...saved.taskNumbers.filter((number) => number !== taskNumber),
          ].slice(0, MAX_TASK_PRIORITIES),
        },
  );
}

/** Reads the person's order again (after a play that may have put a task first). */
export function rereadPriorities(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: euKeys.priorities, exact: true });
}

/** The person's saved order, task numbers most important first. Empty while loading. */
export function useMyPriorities({ enabled = true }: { enabled?: boolean } = {}): readonly number[] {
  const query = useQuery({ ...myPrioritiesQuery, enabled });
  return query.data?.taskNumbers ?? NO_PRIORITIES;
}

/**
 * Saves the order after a drag on the priority number (`dragged`: the rows as now shown;
 * `runningTaskNumber`: the task shown first because its play runs, see `orderAfterDrag`).
 */
export function useSaveMyPriorities(): (
  dragged: readonly number[],
  runningTaskNumber?: number | null,
) => void {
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

  return (dragged, runningTaskNumber = null) => {
    const previous = queryClient.getQueryData<MyTaskPrioritiesResponse>(euKeys.priorities);
    const saved = previous?.taskNumbers ?? NO_PRIORITIES;
    const order = orderAfterDrag(dragged, saved, runningTaskNumber);
    // A read still on its way would bring back the order from before the drag.
    void queryClient.cancelQueries({ queryKey: euKeys.priorities });
    // Set before the save starts, so the row lands where it was dropped without a flicker.
    queryClient.setQueryData<MyTaskPrioritiesResponse>(euKeys.priorities, { taskNumbers: order });
    save.mutate({ order, previous });
  };
}
