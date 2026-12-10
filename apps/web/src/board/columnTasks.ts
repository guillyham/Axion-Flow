// The tasks a board column has loaded. A column can hold thousands of tasks (Sprint 161: 1,808
// delivered; a Backlog, hundreds), so every column loads its first 30 in its board order and 20
// more each time the person asks ("Carregar mais", Column.tsx; the sizes are in api.ts). Its count comes
// from the server (`GET /boards/:id/task-counts`), not from what was loaded. A collapsed done
// column loads nothing.
//
// The order is the board's: an open column by position (where people drag cards), a done column
// newest delivered first. The board's filters and the column's "Buscar em" text go to the server
// with every page, so a filter or a search finds tasks that are not loaded.
//
// It is one plain query per column, not an infinite query, so the board can read every column
// at once (`useQueries`, useColumns.ts) and hand them all to the drag. A refetch (a live event)
// reloads as many tasks as the column was showing, so the list does not shrink back to its first
// page under the person's eyes, and a change to a task further down only changes the count.
import type { TaskFilterParams, TaskListOrder, TaskCardResponse } from '@rr/shared';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { api, COLUMN_FIRST_PAGE, COLUMN_NEXT_PAGE } from '../api.js';
import { keys } from '../queries.js';

export type ColumnTasks = {
  /** In the column's order. */
  items: TaskCardResponse[];
  /** Where the next page starts; null once everything is loaded. */
  nextCursor: string | null;
};

export type ColumnKey = {
  boardId: string;
  stageId: string;
  order: TaskListOrder;
  /** The board's filters, and the column's search as `search`. */
  filters: TaskFilterParams;
};

/** Pages from the start until at least `atLeast` tasks are loaded (or the column ends). */
export async function loadColumn(column: ColumnKey, atLeast: number): Promise<ColumnTasks> {
  const items: TaskCardResponse[] = [];
  let cursor: string | null = null;
  do {
    const limit = cursor === null ? COLUMN_FIRST_PAGE : COLUMN_NEXT_PAGE;
    const page = await api.columnPage(column, cursor, limit);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== null && items.length < atLeast);
  return { items, nextCursor: cursor };
}

export function columnQueryKey(column: ColumnKey) {
  return keys.column(column.boardId, column.stageId, column.order, column.filters);
}

export function columnQuery(queryClient: QueryClient, column: ColumnKey) {
  const queryKey = columnQueryKey(column);
  return queryOptions({
    queryKey,
    queryFn: () => {
      const shown = queryClient.getQueryData<ColumnTasks>(queryKey)?.items.length ?? 0;
      return loadColumn(column, shown);
    },
    // A new search or filter keeps the list on screen until its answer comes. An empty column
    // in between unmounted the cards, and with them a menu or dialog open on one of them.
    // (`keepPreviousData` does not reach here: useQueries gives a new key a new observer.)
    placeholderData: () => latestLoaded(queryClient, column),
  });
}

/** The column's most recently loaded list under any search or filter: what it shows now. */
function latestLoaded(queryClient: QueryClient, column: ColumnKey): ColumnTasks | undefined {
  const stageQueries = queryClient.getQueryCache().findAll({
    queryKey: [...keys.boardColumns(column.boardId), column.stageId],
  });
  let latest: { data: ColumnTasks; updatedAt: number } | undefined;
  for (const query of stageQueries) {
    const data = query.state.data as ColumnTasks | undefined;
    if (data === undefined) continue;
    if (latest === undefined || query.state.dataUpdatedAt > latest.updatedAt) {
      latest = { data, updatedAt: query.state.dataUpdatedAt };
    }
  }
  return latest?.data;
}

/** Adds the column's next page to what it shows. Does nothing once the column is complete. */
export async function loadNextColumnPage(
  queryClient: QueryClient,
  column: ColumnKey,
): Promise<void> {
  const queryKey = columnQueryKey(column);
  const loaded = queryClient.getQueryData<ColumnTasks>(queryKey);
  if (!loaded || loaded.nextCursor === null) return;
  const page = await api.columnPage(column, loaded.nextCursor, COLUMN_NEXT_PAGE);
  queryClient.setQueryData<ColumnTasks>(queryKey, (current) => {
    // A refetch or a move that ended meanwhile already holds a newer list: keep it.
    if (current !== loaded) return current;
    return { items: [...current.items, ...page.items], nextCursor: page.nextCursor };
  });
}
