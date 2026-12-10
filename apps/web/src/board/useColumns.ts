// The board's loaded columns (every one on screen but a collapsed done column): their loaded
// tasks, whether more remain, and loading the next page (columnTasks.ts).
import type { TaskCardResponse } from '@rr/shared';
import { useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useCallback, useRef } from 'react';
import {
  columnQuery,
  loadNextColumnPage,
  type ColumnKey,
  type ColumnTasks,
} from './columnTasks.js';

export type Columns = {
  /**
   * The loaded tasks of each column, by stage id. A column's list keeps its identity while it
   * holds the same tasks, so the cards of a column nothing happened to do not draw again.
   */
  tasks: ReadonlyMap<string, readonly TaskCardResponse[]>;
  /** Whether the column has tasks not loaded yet. */
  hasMore: (stageId: string) => boolean;
  /**
   * Whether the column's first page is still on its way (nothing to show yet): the column draws
   * placeholder cards meanwhile. Each column answers for itself, so one slow column never holds
   * the others back.
   */
  isLoading: (stageId: string) => boolean;
  /** Loads the column's next page; a call while one is on its way is ignored. Stable. */
  loadMore: (stageId: string) => void;
};

type Loaded = {
  tasks: Map<string, readonly TaskCardResponse[]>;
  withMore: Set<string>;
  /** The columns whose first page has not come yet. */
  pending: Set<string>;
};

const NONE: readonly TaskCardResponse[] = [];

/** `columns` must keep its identity while it holds the same columns (a memo). */
export function useColumns(columns: readonly ColumnKey[]): Columns {
  const queryClient = useQueryClient();
  const loading = useRef(new Set<string>());
  const latestColumns = useRef(columns);
  latestColumns.current = columns;

  // Read together, so the result keeps its identity while no column changed.
  const combine = useCallback(
    (results: UseQueryResult<ColumnTasks>[]): Loaded => {
      const loaded: Loaded = { tasks: new Map(), withMore: new Set(), pending: new Set() };
      columns.forEach((column, index) => {
        const data = results[index]?.data;
        loaded.tasks.set(column.stageId, data?.items ?? NONE);
        if (data === undefined && results[index]?.isPending) loaded.pending.add(column.stageId);
        if (data && data.nextCursor !== null) loaded.withMore.add(column.stageId);
      });
      return loaded;
    },
    [columns],
  );
  const { tasks, withMore, pending } = useQueries({
    queries: columns.map((column) => columnQuery(queryClient, column)),
    combine,
  });

  const loadMore = useCallback(
    (stageId: string) => {
      const column = latestColumns.current.find((candidate) => candidate.stageId === stageId);
      if (column === undefined || loading.current.has(stageId)) return;
      loading.current.add(stageId);
      void loadNextColumnPage(queryClient, column).finally(() => {
        loading.current.delete(stageId);
      });
    },
    [queryClient],
  );

  return {
    tasks,
    hasMore: (stageId) => withMore.has(stageId),
    isLoading: (stageId) => pending.has(stageId),
    loadMore,
  };
}
