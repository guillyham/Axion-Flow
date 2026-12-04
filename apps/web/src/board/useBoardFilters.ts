// The board's filters and whether the filter sidebar is open, kept in this browser so they
// survive a reload: the filters per board, the sidebar for every board. Saved views
// (pending/board.ts) are what will carry filters to other browsers and people.
// Storage can be missing or refuse a write (private windows, full quota); the board then works
// for the visit and starts clean next time.
import { useCallback, useMemo, useState } from 'react';
import { readStorage, writeStorage } from '../browserStorage.js';
import { NO_FILTERS, readStoredFilters, type BoardFilters } from './filters.js';

const filtersKey = (boardId: string) => `rr:board-filters:${boardId}`;
const SIDEBAR_KEY = 'rr:board-filters-open';

export function useBoardFilters(boardId: string) {
  // Read once per board (a board switch reads that board's own filters), so the board's memos
  // see the same object until the filters change.
  const stored = useMemo(() => readStoredFilters(readStorage(filtersKey(boardId))), [boardId]);
  const [byBoard, setByBoard] = useState<Record<string, BoardFilters>>({});
  const filters = byBoard[boardId] ?? stored;

  const setFilters = useCallback(
    (next: BoardFilters) => {
      setByBoard((current) => ({ ...current, [boardId]: next }));
      writeStorage(filtersKey(boardId), JSON.stringify(next));
    },
    [boardId],
  );

  return { filters, setFilters, clear: () => setFilters(NO_FILTERS) };
}

/**
 * The widest window in which the open sidebar floats over the board (board-filters.css): there it
 * would cover the first column, so the board starts with it folded.
 */
export const FLOATING_SIDEBAR_WIDTH = 760;

/**
 * Whether the sidebar starts open: as the person last left it, except in a narrow window, where
 * it starts folded whatever was stored (owner report, 2026-12-03: at 450 px it hid the board).
 */
export function sidebarStartsOpen(stored: string | null, windowWidth: number): boolean {
  if (windowWidth <= FLOATING_SIDEBAR_WIDTH) return false;
  return stored !== 'closed';
}

export function useFilterSidebarOpen() {
  const [isOpen, setIsOpen] = useState(() =>
    sidebarStartsOpen(readStorage(SIDEBAR_KEY), window.innerWidth),
  );
  const setOpen = (open: boolean) => {
    setIsOpen(open);
    writeStorage(SIDEBAR_KEY, open ? 'open' : 'closed');
  };
  return { isOpen, setOpen };
}
