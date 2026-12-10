// What board Configurações shows and saves, apart from the components so it can be tested on its
// own. Which tabs and sections a person gets follows the server's own checks (spec §23): the name,
// the sprint and the teams need `boards.edit_settings`, taking people on and off
// `boards.manage_members`, the automations `boards.manage_rules`. A tab or section whose every
// change would be refused is not offered.
//
// Geral holds the board itself (name, sprint) and who has access (teams, people): the owner merged
// the old Acesso tab into it (2026-12-03), so the tabs are Geral and Automações.
import type { BoardDetailResponse, UpdateBoardBody } from '@rr/shared';
import { canOnBoard } from '../permissions/can.js';
import { canSaveSprint } from '../board-list/SprintFields.js';

export const BOARD_SETTINGS_TABS = ['general', 'automations'] as const;
export type BoardSettingsTab = (typeof BOARD_SETTINGS_TABS)[number];

/** Geral's two sections: the board's name and sprint, and who has access to it. */
export type GeneralSections = { details: boolean; access: boolean };

/** A board as far as what the person may do on it: opened, or a card of Quadros. */
type BoardWithActions = Pick<BoardDetailResponse, 'allowedBoardActions'>;

export function generalSections(board: BoardWithActions): GeneralSections {
  const mayEditSettings = canOnBoard(board, 'boards.edit_settings');
  return {
    details: mayEditSettings,
    // The teams follow the settings switch, the people their own (AccessPanel.tsx).
    access: mayEditSettings || canOnBoard(board, 'boards.manage_members'),
  };
}

/** The tabs this person may use on this board, in order; empty for someone who may change nothing. */
export function boardSettingsTabs(board: BoardWithActions): BoardSettingsTab[] {
  const sections = generalSections(board);
  const allowed: Record<BoardSettingsTab, boolean> = {
    general: sections.details || sections.access,
    automations: canOnBoard(board, 'boards.manage_rules'),
  };
  return BOARD_SETTINGS_TABS.filter((tab) => allowed[tab]);
}

/** The tab to open on: the one asked for when allowed, otherwise the first allowed one. */
export function firstTab(
  allowed: readonly BoardSettingsTab[],
  asked: BoardSettingsTab,
): BoardSettingsTab | undefined {
  return allowed.includes(asked) ? asked : allowed[0];
}

/** Geral as typed: the name and the sprint, days as `<input type="date">` gives them or ''. */
export type GeneralDraft = { name: string; isSprint: boolean; startsOn: string; endsOn: string };

export function generalDraftOf(
  board: Pick<BoardDetailResponse, 'name' | 'isSprint' | 'sprintStartsOn' | 'sprintEndsOn'>,
): GeneralDraft {
  return {
    name: board.name,
    isSprint: board.isSprint,
    startsOn: board.sprintStartsOn ?? '',
    endsOn: board.sprintEndsOn ?? '',
  };
}

/** Only what differs from the board, so Salvar sends (and the history records) just that. */
export function generalChanges(
  board: Pick<BoardDetailResponse, 'name' | 'isSprint' | 'sprintStartsOn' | 'sprintEndsOn'>,
  draft: GeneralDraft,
): UpdateBoardBody {
  const saved = generalDraftOf(board);
  const changes: UpdateBoardBody = {};
  const name = draft.name.trim();
  if (name !== saved.name) changes.name = name;
  if (draft.isSprint !== saved.isSprint) changes.isSprint = draft.isSprint;
  if (draft.startsOn !== saved.startsOn) changes.sprintStartsOn = draft.startsOn || null;
  if (draft.endsOn !== saved.endsOn) changes.sprintEndsOn = draft.endsOn || null;
  return changes;
}

/** A board needs a name, and a sprint its two days in order (the server refuses the rest). */
export function canSaveGeneral(draft: GeneralDraft): boolean {
  return draft.name.trim() !== '' && canSaveSprint(draft);
}
