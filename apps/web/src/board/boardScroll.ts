// The board keeps its place (owner report 2026-12-10: "coming back to the board resets our
// position"). Opening a task as a tab, or going anywhere else, leaves the board's screen, and the
// way back draws it anew at its start: scrolled back to its first column and to the top of every
// column. So when the person leaves a board it remembers how far the board was scrolled sideways
// and each column down, and puts them back when that board shows again, however the person comes
// back: closing the task's tab, the board's tab in the strip, Back, the board list.
//
// Its areas are marked `data-board-scroll` (board.tsx, Column.tsx), not `data-remember-scroll`:
// the board has only this memory of its place, so a task's origin (task/taskOrigins.ts, which
// keeps the `data-remember-scroll` areas) never puts an older place back over a newer one.
// Kept for this browser tab (sessionStorage), like the origins, so a task reloaded in its tab
// still closes back to the board as it was.
import { useRouter } from '@tanstack/react-router';
import { useEffect } from 'react';
import { readSessionStorage, writeSessionStorage } from '../browserStorage.js';
import {
  areasMarked,
  isScrollPositions,
  restoreScrollPositions,
  scrollPositions,
  type ScrollPositions,
} from '../components/pageScroll.js';

const STORAGE_KEY = 'rr.boardScroll';

/** The board's scrolled areas: 'board' sideways, and each column by its stage's id. */
function boardAreas(): Map<string, HTMLElement> {
  return areasMarked('data-board-scroll');
}

type StoredPlaces = Record<string, ScrollPositions>;

function readPlaces(): StoredPlaces {
  const raw = readSessionStorage(STORAGE_KEY);
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, ScrollPositions] =>
        isScrollPositions(entry[1]),
      ),
    );
  } catch {
    return {};
  }
}

/** Where board `boardId` was scrolled when the person last left it. */
export function rememberedBoardPlace(boardId: string): ScrollPositions {
  return readPlaces()[boardId] ?? {};
}

export function rememberBoardPlace(boardId: string, place: ScrollPositions): void {
  writeSessionStorage(STORAGE_KEY, JSON.stringify({ ...readPlaces(), [boardId]: place }));
}

/**
 * Puts board `boardId` back where the person left it, once its columns show, and remembers its
 * place when the person leaves it. The router announces a navigation before it draws the next
 * screen, so the board is still on screen to be measured.
 */
export function useBoardPlace(boardId: string): void {
  const router = useRouter();
  useEffect(() => {
    restoreScrollPositions(window.location.pathname, rememberedBoardPlace(boardId), boardAreas);
    return router.subscribe('onBeforeNavigate', (navigation) => {
      if (navigation.pathChanged) rememberBoardPlace(boardId, scrollPositions(boardAreas));
    });
  }, [router, boardId]);
}
