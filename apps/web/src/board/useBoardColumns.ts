// The board's loaded columns and counts share one search, including collapsed stage counts.
// Columns and counts load on their own requests, so each part of the board draws as soon as its
// own answer comes (owner request 2026-12-09).
import type { StageResponse, TaskFilterParams } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { boardTaskCountsQuery, keys } from '../queries.js';
import type { ColumnKey } from './columnTasks.js';
import { isDoneStage } from './doneColumns.js';
import { useColumns } from './useColumns.js';

export function useBoardColumns(
  boardId: string,
  loadedStages: readonly StageResponse[],
  filters: TaskFilterParams,
) {
  const [searches, setSearches] = useState<Readonly<Record<string, string>>>({});
  const search = searches[boardId] ?? '';
  const onSearch = useCallback(
    (text: string) => {
      setSearches((old) => ({ ...old, [boardId]: text }));
    },
    [boardId],
  );
  const searchedFilters = search === '' ? filters : { ...filters, search };
  const built: ColumnKey[] = loadedStages.map((stage) => ({
    boardId,
    stageId: stage.id,
    // The board's order: by position where people drag; newest delivered first when done.
    order: isDoneStage(stage) ? 'newestInStage' : 'position',
    filters: searchedFilters,
  }));
  // The same list while the same columns load the same way, so their queries stay put.
  const builtKey = JSON.stringify(built);
  const columnKeys = useMemo(() => JSON.parse(builtKey) as ColumnKey[], [builtKey]);
  const columns = useColumns(columnKeys);

  const counts = useQuery(boardTaskCountsQuery(boardId, searchedFilters));

  /**
   * What a column's header says: the server's count (with the search), null while it is not
   * known yet, which the header shows as a placeholder rather than a 0. The counts come on their
   * own request, so the columns never wait for them: until they come, or if they fail, a column
   * that loaded every task it has counts those.
   */
  const countOf = (stageId: string): number | null => {
    if (counts.data) return counts.data.get(stageId) ?? 0;
    const isComplete = !columns.isLoading(stageId) && !columns.hasMore(stageId);
    const loaded = columns.tasks.get(stageId);
    if (loaded !== undefined && (isComplete || counts.isError)) return loaded.length;
    return null;
  };

  const columnOf = useCallback(
    (stageId: string) => columnKeys.find((column) => column.stageId === stageId),
    [columnKeys],
  );

  return {
    columns,
    columnOf,
    countOf,
    /** The counts' query key: a move changes them at once (useCardMoves.ts). */
    countsKey: keys.boardTaskCounts(boardId, searchedFilters),
    search,
    clearSearch: () => onSearch(''),
    onSearch,
  };
}
