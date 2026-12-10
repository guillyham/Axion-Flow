// What a board card's ⋯ on Quadros offers: what the person's profile lets them do on that board, as
// the server lists it (`allowedBoardActions` in GET /boards). Being the board's admin gives nothing
// by itself (spec §23).
import type { BoardListItemResponse } from '@rr/shared';
import { boardSettingsTabs } from '../board-settings/boardSettingsRules.js';
import { canOnBoard } from '../permissions/can.js';

export type BoardMenuEntries = {
  /** Bloquear / Desbloquear: one of the board's settings. */
  lock: boolean;
  /** Configurações: whenever one of its tabs would open. */
  settings: boolean;
  delete: boolean;
};

/** The entries this person gets on the board; null when there is none, so no ⋯ either. */
export function boardMenuEntries(
  board: Pick<BoardListItemResponse, 'allowedBoardActions'>,
): BoardMenuEntries | null {
  const entries = {
    lock: canOnBoard(board, 'boards.edit_settings'),
    settings: boardSettingsTabs(board).length > 0,
    delete: canOnBoard(board, 'boards.archive'),
  };
  return entries.lock || entries.settings || entries.delete ? entries : null;
}
