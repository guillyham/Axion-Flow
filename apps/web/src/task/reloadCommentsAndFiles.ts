// What a comment or a file the person writes reloads at once: only the task's comments, files or
// both, the lists the write changed. Its live echo skips them (live/ownWrites.ts) and brings the
// rest the write changes, once: the comment count on the task, Registro, the clip on the card
// (live/eventKeys.ts). Reloading the whole task here asked for parts no comment or file changes
// (time, Planejamento, people, the chain), and the echo then asked for the comments again.
import type { QueryClient, QueryFilters } from '@tanstack/react-query';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';

export type TaskList = 'comments' | 'files';

function listFilter(taskNumber: number, list: TaskList): QueryFilters {
  if (list === 'comments') return { queryKey: keys.taskComments(taskNumber) };
  return { queryKey: keys.taskAttachments(taskNumber) };
}

/** Reloads `lists` of each task in `taskNumbers`, and tells the writes' echoes not to. */
export function reloadCommentsAndFiles(
  queryClient: QueryClient,
  taskNumbers: readonly number[],
  lists: readonly TaskList[],
): void {
  for (const taskNumber of new Set(taskNumbers)) {
    const filters = lists.map((list) => listFilter(taskNumber, list));
    ownWrites.remember(taskNumber, filters);
    for (const filter of filters) void queryClient.invalidateQueries(filter);
  }
}
