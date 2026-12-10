// The board's alerts for the ⚠ on the tab strip (boardAlerts.ts has the rules). The counts sit
// under the board's tasks key, so the live events that reload the board's cards reload them too.
// The blocked count waits for the board's columns: it reads the description of every open task,
// the slowest request the board sends (1.2 s on a 5,000-task sprint), and on the small server it
// slowed the columns down when it went with them (owner request 2026-12-09,
// docs/reports/2026-12-09-board-load.md).
import { useIsFetching, useQueryClient, useQuery } from '@tanstack/react-query';
import { boardTaskCountsQuery, boardBlockedCountQuery, keys } from '../queries.js';
import {
  countAcrossColumns,
  lateFilters,
  URGENT_FILTERS,
  type BoardAlerts,
} from './boardAlerts.js';

export function useBoardAlerts(boardId: string): BoardAlerts {
  // "Late" counts from the start of today, so a new day is the only time that matters.
  const today = new Date().toDateString();
  const urgent = useQuery(boardTaskCountsQuery(boardId, URGENT_FILTERS));
  const late = useQuery(boardTaskCountsQuery(boardId, lateFilters(new Date(today))));
  const columnsHaveCome = useColumnsHaveCome(boardId);
  const blocked = useQuery({ ...boardBlockedCountQuery(boardId), enabled: columnsHaveCome });
  return {
    urgent: countAcrossColumns(urgent.data),
    late: countAcrossColumns(late.data),
    blocked: blocked.data?.count ?? 0,
  };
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
