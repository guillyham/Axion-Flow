// A board's blocked tasks (blockedTasks.ts), read by the ⚠ on the tab strip and by each card's ⚠.
// They sit under the board's tasks key, so the live events that reload the board's cards (a task
// edited, a file added) and those that reload the board (its column rules changed) reload them too.
//
// The request reads the description of every open task, the slowest one the board sends (1.2 s on
// a 5,000-task sprint), and on the small server it slowed the columns down when it went with them
// (owner request 2026-12-09, docs/reports/2026-12-09-board-load.md). So it waits for the board's
// columns, and only the tab strip's ⚠ sends it (it is on screen whenever its board is): the cards
// only read the answer, since hundreds of them each watching the columns would cost more.
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnRuleResponse, TaskCardResponse } from '@rr/shared';
import { boardBlockedTasksQuery, keys } from '../queries.js';
import type { BlockedTasks } from './blockedTasks.js';

const NOT_BLOCKED: readonly ColumnRuleResponse[] = [];

/** The board's blocked tasks, asked for once its columns have come; undefined until then. */
export function useBlockedTasks(boardId: string): BlockedTasks | undefined {
  const columnsHaveCome = useColumnsHaveCome(boardId);
  return useQuery({ ...boardBlockedTasksQuery(boardId), enabled: columnsHaveCome }).data;
}

/** The column rules the task misses: none while it is not blocked, or before the answer comes. */
export function useTaskBlockingRules(
  task: Pick<TaskCardResponse, 'id' | 'boardId'>,
): readonly ColumnRuleResponse[] {
  const { data } = useQuery({
    ...boardBlockedTasksQuery(task.boardId),
    enabled: false,
    select: (blocked) => blocked[task.id] ?? NOT_BLOCKED,
  });
  return data ?? NOT_BLOCKED;
}

/**
 * Whether the board's columns have come: none is being fetched and at least one has answered.
 * A board screen that has not asked for its columns yet does not count as having them.
 */
function useColumnsHaveCome(boardId: string): boolean {
  const queryClient = useQueryClient();
  const fetching = useIsFetching({ queryKey: keys.boardColumns(boardId) });
  if (fetching > 0) return false;
  const columns = queryClient.getQueryCache().findAll({ queryKey: keys.boardColumns(boardId) });
  return columns.some((column) => column.state.status !== 'pending');
}
