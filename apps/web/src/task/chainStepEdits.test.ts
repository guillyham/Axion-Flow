// What each ⋯ choice of a Tarefas encadeadas step sends (owner, 2026-12-10): the steps still to be
// created, in order, with the one changed: removed, moved up or down, made Contínua or not; a step
// added goes at the end. Created steps never move, so a step cannot go above them.
import type { ChainFollowupResponse, TaskPlanningResponse } from '@rr/shared';
import { describe, expect, test } from 'vitest';
import {
  addableTypes,
  editedSteps,
  ownPendingSteps,
  ruleFollowupTypeIds,
  stepMoves,
} from './chainStepEdits.js';

const step = (typeId: string, isOngoing = false) => ({ typeId, isOngoing });

function followup(
  typeId: string,
  round: number,
  position: number,
  isCreated = false,
): ChainFollowupResponse {
  return {
    id: `${typeId}-${round}`,
    round,
    position,
    typeId,
    typeName: typeId,
    maxDurationMinutes: null,
    isOngoing: false,
    task: isCreated
      ? { number: 1, title: 't', stageName: 's', isDone: false, assignees: [] }
      : null,
  };
}

describe('editedSteps', () => {
  const steps = [step('REV'), step('TEST'), step('DOC')];

  test('removing takes the step out and keeps the others in order', () => {
    expect(editedSteps(steps, 'TEST', { kind: 'remove' })).toEqual([step('REV'), step('DOC')]);
  });

  test('moving up or down swaps it with its neighbour', () => {
    expect(editedSteps(steps, 'TEST', { kind: 'move', by: -1 })).toEqual([
      step('TEST'),
      step('REV'),
      step('DOC'),
    ]);
    expect(editedSteps(steps, 'TEST', { kind: 'move', by: 1 })).toEqual([
      step('REV'),
      step('DOC'),
      step('TEST'),
    ]);
  });

  test('a move past either end changes nothing', () => {
    expect(editedSteps(steps, 'REV', { kind: 'move', by: -1 })).toEqual(steps);
    expect(editedSteps(steps, 'DOC', { kind: 'move', by: 1 })).toEqual(steps);
  });

  test('Contínua is set on that step only', () => {
    expect(editedSteps(steps, 'DOC', { kind: 'ongoing', isOngoing: true })).toEqual([
      step('REV'),
      step('TEST'),
      step('DOC', true),
    ]);
  });

  test('a step is added at the end', () => {
    expect(editedSteps(steps, 'NEW', { kind: 'add' })).toEqual([...steps, step('NEW')]);
  });

  test('type ids match whatever their case', () => {
    expect(editedSteps(steps, 'test', { kind: 'remove' })).toEqual([step('REV'), step('DOC')]);
  });
});

describe('stepMoves', () => {
  test('the first step cannot go up, the last cannot go down', () => {
    const steps = [step('REV'), step('TEST')];
    expect(stepMoves(steps, 'REV')).toEqual({ canMoveUp: false, canMoveDown: true });
    expect(stepMoves(steps, 'TEST')).toEqual({ canMoveUp: true, canMoveDown: false });
  });
});

describe('ownPendingSteps', () => {
  test('the latest round’s steps still to be created, in order', () => {
    const followups = [
      followup('REV', 1, 0, true),
      followup('TEST', 1, 1, true),
      followup('REV', 2, 0, true),
      followup('TEST', 2, 1),
      followup('DOC', 2, 2),
    ];
    expect(ownPendingSteps(followups)).toEqual([step('TEST'), step('DOC')]);
  });

  test('none on a task without a chain', () => {
    expect(ownPendingSteps([])).toEqual([]);
  });
});

describe('ruleFollowupTypeIds', () => {
  test('the rule’s steps after its own task', () => {
    const group = {
      rows: [
        { typeId: 'WEB', role: 'created' },
        { typeId: 'REV', role: 'followup' },
        { typeId: 'TEST', role: 'followup' },
      ],
    } as TaskPlanningResponse['groups'][number];
    expect(ruleFollowupTypeIds(group)).toEqual(['REV', 'TEST']);
  });
});

describe('addableTypes', () => {
  test('every type but those already in the chain, by name', () => {
    const types = [
      { id: 'TEST', name: 'Teste' },
      { id: 'DOC', name: 'Documentação' },
      { id: 'REV', name: 'Revisão' },
    ];
    expect(addableTypes(types, ['rev'])).toEqual([
      { id: 'DOC', name: 'Documentação' },
      { id: 'TEST', name: 'Teste' },
    ]);
  });
});
