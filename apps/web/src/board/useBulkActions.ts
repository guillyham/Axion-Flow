// The board's bulk actions (spec §27): which action dialog is open and for which tasks, and what
// happens after the answer: the board reloads, the selection clears, the delivery prompt lists
// every next follow-up (once, §22), and a report stays when some task was refused. Open task
// screens are left to the live event each changed task sends (live/eventKeys.ts).
import type { BulkTaskResponse } from '@rr/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useOfferAfterMove } from '../components/FollowupPrompt.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';
import type { BulkActionId } from './bulkActions.js';

export type OpenBulkAction = { action: BulkActionId; numbers: readonly number[] };

export function useBulkActions(boardId: string, clearSelection: () => void) {
  const queryClient = useQueryClient();
  const offerAfterMove = useOfferAfterMove();
  const [open, setOpen] = useState<OpenBulkAction | null>(null);
  const [report, setReport] = useState<BulkTaskResponse | null>(null);

  // Stable: the board's memoised cards take it (a Backlog row's ⊕).
  const start = useCallback((action: BulkActionId, numbers: readonly number[]) => {
    setReport(null);
    setOpen({ action, numbers });
  }, []);

  const done = (result: BulkTaskResponse) => {
    ownWrites.rememberBoardsReloaded(open?.numbers ?? [], [boardId]);
    setOpen(null);
    clearSelection();
    setReport(result.refused.length > 0 ? result : null);
    offerAfterMove({
      nextFollowups: result.nextFollowups.map((next) => next.followup),
      ruleOffers: result.ruleOffers,
    });
    void queryClient.invalidateQueries({ queryKey: keys.boardTasks(boardId) });
  };

  return {
    open,
    report,
    start,
    done,
    close: () => setOpen(null),
    closeReport: () => setReport(null),
  };
}
