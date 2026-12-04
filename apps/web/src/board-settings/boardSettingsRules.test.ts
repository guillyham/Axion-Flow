// Board Configurações: which tabs and Geral sections a person gets, where it opens, and what
// Geral's Salvar sends.
import type { BoardDetailResponse } from '@rr/shared';
import { describe, expect, test } from 'vitest';
import {
  boardSettingsTabs,
  canSaveGeneral,
  generalSections,
  firstTab,
  generalChanges,
  generalDraftOf,
} from './boardSettingsRules.js';

function board(
  allowedBoardActions: BoardDetailResponse['allowedBoardActions'],
  fields: Partial<BoardDetailResponse> = {},
): BoardDetailResponse {
  return {
    name: 'Sprint 161',
    isSprint: true,
    sprintStartsOn: '2026-12-01',
    sprintEndsOn: '2026-12-12',
    allowedBoardActions,
    ...fields,
  } as BoardDetailResponse;
}

describe('boardSettingsTabs', () => {
  test('a board admin gets Geral and Automações, in that order', () => {
    const admin = board(['boards.edit_settings', 'boards.manage_members', 'boards.manage_rules']);

    expect(boardSettingsTabs(admin)).toEqual(['general', 'automations']);
  });

  test('someone who may only manage the rules gets only Automações', () => {
    expect(boardSettingsTabs(board(['boards.manage_rules']))).toEqual(['automations']);
  });

  test('someone who may only take people on and off gets Geral, for its access section', () => {
    expect(boardSettingsTabs(board(['boards.manage_members']))).toEqual(['general']);
  });

  test('a plain member gets no tab', () => {
    expect(boardSettingsTabs(board(undefined))).toEqual([]);
  });
});

describe('generalSections', () => {
  test('a board admin sees the board section and who has access', () => {
    const admin = board(['boards.edit_settings', 'boards.manage_members']);

    expect(generalSections(admin)).toEqual({ details: true, access: true });
  });

  test('who may only take people on and off sees only who has access', () => {
    expect(generalSections(board(['boards.manage_members']))).toEqual({
      details: false,
      access: true,
    });
  });

  test('who may change the settings also edits the teams, so sees both', () => {
    expect(generalSections(board(['boards.edit_settings']))).toEqual({
      details: true,
      access: true,
    });
  });
});

describe('firstTab', () => {
  test('opens on the tab asked for when it is allowed, otherwise on the first allowed one', () => {
    expect(firstTab(['general', 'automations'], 'automations')).toBe('automations');
    expect(firstTab(['automations'], 'general')).toBe('automations');
    expect(firstTab([], 'general')).toBeUndefined();
  });
});

describe('Geral', () => {
  test('sends nothing while nothing changed', () => {
    const sprint = board([]);

    expect(generalChanges(sprint, generalDraftOf(sprint))).toEqual({});
  });

  test('sends only the changed fields, the name trimmed and a cleared day as null', () => {
    const sprint = board([]);
    const draft = { ...generalDraftOf(sprint), name: '  Sprint 162 ', endsOn: '' };

    expect(generalChanges(sprint, draft)).toEqual({ name: 'Sprint 162', sprintEndsOn: null });
  });

  test('a name of only spaces cannot be saved, nor a sprint without both days', () => {
    const sprint = generalDraftOf(board([]));

    expect(canSaveGeneral({ ...sprint, name: '   ' })).toBe(false);
    expect(canSaveGeneral({ ...sprint, startsOn: '' })).toBe(false);
    expect(canSaveGeneral({ ...sprint, isSprint: false, startsOn: '' })).toBe(true);
  });
});
