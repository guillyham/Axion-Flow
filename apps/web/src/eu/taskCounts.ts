// The small counts of a task in the Eu list (eu.dc.html): comments are real
// (TaskListRowResponse.commentCount); checklist items and files have no data in our API yet and come from
// pending/eu.ts, empty until they do.
import type { TaskListRowResponse } from '@rr/shared';
import type { PendingTaskCounts } from '../pending/eu.js';

/** How many comments, checklist items and files a task has. */
export type TaskCounts = PendingTaskCounts & { comments: number };

const NOTHING_PENDING: PendingTaskCounts = { checklistDone: 0, checklistTotal: 0, files: 0 };

export function taskCountsOf(
  task: TaskListRowResponse,
  pending: PendingTaskCounts = NOTHING_PENDING,
): TaskCounts {
  return { ...pending, comments: task.commentCount };
}
