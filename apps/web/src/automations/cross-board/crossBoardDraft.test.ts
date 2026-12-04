import { describe, expect, it } from 'vitest';
import {
  bodyOf,
  draftProblems,
  emptyDraft,
  previewBodyOf,
  type CrossBoardDraft,
} from './crossBoardDraft.js';

const STAGE = '01JSTAGE00000000000000000A';
const TYPE = '01JTYPE000000000000000000A';
const BOARD = '01JBOARD00000000000000000A';

const complete: CrossBoardDraft = {
  ...emptyDraft('Sprint'),
  name: 'Especificação pronta → Sprint',
  triggerStageId: STAGE,
  createdTypeId: TYPE,
};

describe('a cross-board rule draft', () => {
  it('starts on, for any type, to the current sprint, creating anyway when hours are missing', () => {
    expect(emptyDraft('Sprint')).toMatchObject({
      isEnabled: true,
      taskTypeId: null,
      targetMode: 'current_sprint',
      targetNameStem: 'Sprint',
      missingEstimatePolicy: 'create_and_warn',
    });
  });

  it('lists what is missing in the order the builder shows it', () => {
    expect(draftProblems(emptyDraft(null))).toEqual([
      'name',
      'triggerStageId',
      'targetNameStem',
      'createdTypeId',
    ]);
    expect(draftProblems({ ...complete, targetMode: 'fixed_board' })).toEqual(['targetBoardId']);
    expect(draftProblems(complete)).toEqual([]);
  });

  it('sends only the chosen target, and nothing while something is missing', () => {
    expect(bodyOf(emptyDraft('Sprint'))).toBeNull();
    expect(bodyOf({ ...complete, targetBoardId: BOARD })).toMatchObject({
      targetMode: 'current_sprint',
      targetNameStem: 'Sprint',
      targetBoardId: null,
    });
    expect(bodyOf({ ...complete, targetMode: 'fixed_board', targetBoardId: BOARD })).toMatchObject({
      targetMode: 'fixed_board',
      targetNameStem: null,
      targetBoardId: BOARD,
    });
  });

  it('asks where it would go as soon as the target and type are chosen, name and column or not', () => {
    const early = { ...emptyDraft('Sprint'), createdTypeId: TYPE };
    expect(previewBodyOf(early, STAGE)).toMatchObject({
      triggerStageId: STAGE,
      createdTypeId: TYPE,
    });
    expect(previewBodyOf(early, undefined)).toBeNull();
  });

  // Regression (owner report 2026-12-03): with only "Sprint" chosen, the builder said "Hoje: nenhum
  // quadro com esse nome", because it asked where the rule goes only once a type was chosen too.
  it('asks where it would go once the target is chosen, before the created type', () => {
    expect(previewBodyOf(emptyDraft('Sprint'), STAGE)).toMatchObject({
      targetNameStem: 'Sprint',
      createdTypeId: null,
    });
    expect(previewBodyOf(emptyDraft(null), STAGE)).toBeNull();
  });
});
