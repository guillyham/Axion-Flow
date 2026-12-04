// The board's loaded columns and counts share one search, including collapsed stage counts.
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

  /** What a column's header says: the search's count, else the server's. */
  const countOf = (stageId: string): number => {
    return counts.data?.get(stageId) ?? columns.tasks.get(stageId)?.length ?? 0;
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
