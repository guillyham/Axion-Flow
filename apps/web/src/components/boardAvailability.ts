// Default navigation offers active boards; manual searches and the list toggle reveal locked work.
import type { BoardListItemResponse } from '@rr/shared';

export type BoardAvailability = Pick<BoardListItemResponse, 'isLocked' | 'acceptsNewTasks'>;

export function isBoardLocked(board: BoardAvailability): boolean {
  return board.isLocked || !board.acceptsNewTasks;
}

export function boardsForNavigation<Board extends BoardAvailability>(
  boards: readonly Board[],
): Board[] {
  return boards.filter((board) => !isBoardLocked(board));
}
