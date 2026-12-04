// Which boards the new-task form offers in Quadro: those that take new tasks, newest sprint first.
// A locked board, or a board of a locked team, refuses a new task (422 board_locked or
// team_locked), so offering it only leads to an error on Salvar.
import type { TFunction } from 'i18next';
import { ApiError } from '../api.js';
import { newestNumberFirst } from './boardOrder.js';

type OfferedBoard = { id: string; name: string; acceptsNewTasks: boolean };

export function boardsForNewTask<Board extends OfferedBoard>(boards: readonly Board[]): Board[] {
  return newestNumberFirst(boards.filter((board) => board.acceptsNewTasks));
}

/** Whether the form's chosen board is one it must not keep (a preset that turned out locked). */
export function isClosedBoard(boards: readonly OfferedBoard[], boardId: string | null): boolean {
  if (boardId === null) return false;
  const board = boards.find((candidate) => candidate.id === boardId);
  return board !== undefined && !board.acceptsNewTasks;
}

const KNOWN_REFUSALS = ['board_locked', 'team_locked'] as const;

/** What the form says when the server refuses the new task. */
export function newTaskErrorText(t: TFunction, error: Error): string {
  if (error instanceof ApiError) {
    const known = KNOWN_REFUSALS.find((code) => code === error.code);
    if (known) return t(`task.createRefused.${known}`);
  }
  return t('task.createFailed', { message: error.message });
}
