// The board's alerts for the ⚠ on the tab strip (boardAlerts.ts has the rules). The counts sit
// under the board's tasks key, so the live events that reload the board's cards reload them too.
// The blocked tasks wait for the board's columns (useBlockedTasks.ts says why).
import { useQuery } from '@tanstack/react-query';
import { boardTaskCountsQuery } from '../queries.js';
import {
  countAcrossColumns,
  lateFilters,
  URGENT_FILTERS,
  type BoardAlerts,
} from './boardAlerts.js';
import { blockedTaskCount } from './blockedTasks.js';
import { useBlockedTasks } from './useBlockedTasks.js';

export function useBoardAlerts(boardId: string): BoardAlerts {
  // "Late" counts from the start of today, so a new day is the only time that matters.
  const today = new Date().toDateString();
  const urgent = useQuery(boardTaskCountsQuery(boardId, URGENT_FILTERS));
  const late = useQuery(boardTaskCountsQuery(boardId, lateFilters(new Date(today))));
  const blocked = useBlockedTasks(boardId);
  return {
    urgent: countAcrossColumns(urgent.data),
    late: countAcrossColumns(late.data),
    blocked: blockedTaskCount(blocked),
  };
}
