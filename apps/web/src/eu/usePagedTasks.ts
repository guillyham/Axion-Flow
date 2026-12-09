// Eu lists filter and sort in SQL and load the next page only when asked.
import type { TaskFilterParams, TaskListDirection, TaskListOrder } from '@rr/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, COLUMN_FIRST_PAGE, COLUMN_NEXT_PAGE } from '../api.js';
import type { EuListTab, Situation, SortOrder } from './myTasks.js';
import { euKeys } from './queries.js';

function orderOf(sort: SortOrder | 'number'): TaskListOrder {
  if (sort === 'number') return 'number';
  if (sort === 'recent') return 'newestCreated';
  if (sort === 'news') return 'newestUpdated';
  return 'due';
}

export function usePagedTasks(
  personId: string,
  tab: EuListTab,
  situation: Situation,
  search: string,
  sort: SortOrder | 'number',
  fields: TaskFilterParams,
  /** Which way the order runs; its usual way when left out. */
  direction?: TaskListDirection,
) {
  const [searchTerm, setSearchTerm] = useState(search);
  useEffect(() => {
    const timer = setTimeout(() => setSearchTerm(search), 200);
    return () => clearTimeout(timer);
  }, [search]);
  const scope: TaskFilterParams = { search: searchTerm };
  if (tab === 'mine') scope.assignedTo = personId;
  if (tab === 'created') scope.createdBy = personId;
  if (tab === 'follow') scope.followedBy = personId;
  if (situation !== 'all') scope.stageKind = situation === 'open' ? 'open' : 'done';
  const filters: TaskFilterParams = { ...fields, ...scope };
  const order = orderOf(sort);
  const query = useInfiniteQuery({
    queryKey: [...euKeys.tasks, 'paged', personId, tab, filters, order, direction ?? 'usual'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.taskPage(
        filters,
        order,
        pageParam,
        pageParam === null ? COLUMN_FIRST_PAGE : COLUMN_NEXT_PAGE,
        direction,
      ),
    getNextPageParam: (page) => page.nextCursor,
  });
  return {
    scope,
    tasks: query.data?.pages.flatMap((page) => page.items) ?? [],
    hasMore: query.hasNextPage,
    isLoading: query.isPending,
    isError: query.isError,
    loadMore: () => {
      if (!query.isFetchingNextPage) void query.fetchNextPage();
    },
  };
}
