// The list behind the board switcher (▾ on the board tab): which boards match the "Buscar quadro"
// text, in what order (the person's starred boards first; then the newest sprint
// first, the same order as the new-task form's Quadro picker, boardOrder.ts), and where ↑/↓ move
// the highlight. Kept apart from the component so the
// rules can be tested on their own. A real imported history has 130+ boards, so the
// search has to forgive case and accents ("especificacao" finds "Especificação").
import { matchesEveryWord } from '@rr/shared';

import { newestNumberFirst } from './boardOrder.js';
import { boardsForNavigation, type BoardAvailability } from './boardAvailability.js';

type NamedBoard = BoardAvailability & { id: string; name: string };

/** Every typed word appears somewhere in the name; nothing typed matches every board. */
export function boardNameMatches(name: string, query: string): boolean {
  return matchesEveryWord(name, query);
}

export function matchingBoards<Board extends NamedBoard>(
  boards: readonly Board[],
  query: string,
  favouriteIds: ReadonlySet<string> = new Set(),
): Board[] {
  const available = query.trim() ? boards : boardsForNavigation(boards);
  const matching = newestNumberFirst(available).filter((board) =>
    boardNameMatches(board.name, query),
  );
  const starred = matching.filter((board) => favouriteIds.has(board.id));
  const others = matching.filter((board) => !favouriteIds.has(board.id));
  return [...starred, ...others];
}

/** The result ↑ or ↓ moves to, wrapping around at the ends; -1 when there are no results. */
export function stepHighlight(current: number, count: number, direction: 'up' | 'down'): number {
  if (count === 0) return -1;
  const step = direction === 'down' ? 1 : -1;
  return (current + step + count) % count;
}
