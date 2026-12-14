// The rules behind the new-task form's Fluxo column: the path each type follows on the board, the
// types "Qual o trabalho?" offers, and the hours the sprint's Capacidade will count.
import type { BoardAutomationResponse, ChainRuleResponse, TaskTypeResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { flowOfType, hoursSummary, otherBoardSteps, typesToOffer } from './newTaskFlowRules.js';

function type(id: string, name: string, changes: Partial<TaskTypeResponse> = {}): TaskTypeResponse {
  return {
    id,
    name,
    shortName: null,
    color: null,
    isChainable: true,
    isHidden: false,
    standardEffortMinutes: null,
    workKind: null,
    ...changes,
  };
}

const web = type('web', 'Implementação Web');
const bug = type('bug', 'Corrigir erro');
const spec = type('spec', 'Especificação');
const meeting = type('meeting', 'Reunião');
const archived = type('old', 'Antigo', { isHidden: true });

const rules: ChainRuleResponse[] = [
  {
    triggerTypeId: 'web',
    triggerTypeName: 'Implementação Web',
    followups: [
      {
        typeId: 'review',
        typeName: 'Revisão',
        shortName: null,
        workKind: null,
        maxDurationMinutes: 60,
      },
      {
        typeId: 'test',
        typeName: 'Teste',
        shortName: null,
        workKind: null,
        maxDurationMinutes: null,
      },
    ],
  },
  {
    triggerTypeId: 'bug',
    triggerTypeName: 'Corrigir erro',
    followups: [
      {
        typeId: 'test',
        typeName: 'Teste',
        shortName: null,
        workKind: null,
        maxDurationMinutes: 30,
      },
    ],
  },
];

function automation(changes: Partial<BoardAutomationResponse>): BoardAutomationResponse {
  return {
    id: 'rule-1',
    boardId: 'board-spec',
    name: 'Especificação pronta',
    isEnabled: true,
    triggerStageId: 'stage-done',
    taskTypeId: 'spec',
    targetMode: 'current_sprint',
    targetNameStem: 'Sprint',
    targetBoardId: null,
    createdTypeId: 'web',
    missingEstimatePolicy: 'create_and_warn',
    savedBy: { id: 'user-felipe', name: 'Felipe' },
    targetToday: {
      id: 'board-161',
      name: 'Sprint 161',
      sprintStartsOn: '2026-12-01',
      sprintEndsOn: '2026-12-12',
    },
    rows: [{ typeId: 'web', typeName: 'Implementação Web', role: 'created' }],
    stats: {
      runsLast30Days: 0,
      missingEstimatesLast30Days: 0,
      problemsLast30Days: 0,
      lastProblem: null,
    },
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...changes,
  };
}

describe('flowOfType', () => {
  it('a type with a chain rule follows its steps, this task first', () => {
    expect(flowOfType(web, rules, [])).toEqual({
      kind: 'chain',
      stepNames: ['Implementação Web', 'Revisão', 'Teste'],
    });
  });

  it('a type a "Criar em outro quadro" rule acts on creates on the board it goes to today', () => {
    expect(flowOfType(spec, rules, [automation({})])).toEqual({
      kind: 'otherBoard',
      stepNames: ['Especificação', 'Implementação Web'],
      boardName: 'Sprint 161',
    });
  });

  it('a type with neither is only this task', () => {
    expect(flowOfType(meeting, rules, [automation({})])).toEqual({ kind: 'alone' });
  });

  it('a switched-off rule does not count, and a rule for any type counts for every type', () => {
    expect(flowOfType(spec, [], [automation({ isEnabled: false })])).toEqual({ kind: 'alone' });
    expect(flowOfType(meeting, [], [automation({ taskTypeId: null })])).toMatchObject({
      kind: 'otherBoard',
    });
  });
});

describe('otherBoardSteps', () => {
  it('lists each task the board rules create, with the board and the column that starts them', () => {
    const steps = otherBoardSteps('spec', [automation({})], [{ id: 'stage-done', name: 'Pronto' }]);

    expect(steps).toEqual([
      {
        key: 'rule-1:web',
        typeName: 'Implementação Web',
        boardName: 'Sprint 161',
        stageName: 'Pronto',
      },
    ]);
  });

  it('a rule with no board today still lists its tasks, without a board name', () => {
    const steps = otherBoardSteps('spec', [automation({ targetToday: null })], []);

    expect(steps[0]).toMatchObject({ boardName: null, stageName: null });
  });
});

describe('typesToOffer', () => {
  const types = [bug, meeting, spec, web, archived];
  const flows = new Map([
    ['web', flowOfType(web, rules, [])],
    ['bug', flowOfType(bug, rules, [])],
    ['spec', flowOfType(spec, rules, [automation({})])],
    ['meeting', flowOfType(meeting, rules, [])],
  ]);

  it('types with a flow on this board come first, then the rest, each group as listed', () => {
    expect(typesToOffer(types, flows, '').map((offered) => offered.id)).toEqual([
      'bug',
      'spec',
      'web',
      'meeting',
    ]);
  });

  it('a search keeps the types whose name has it, ignoring case and accents', () => {
    expect(typesToOffer(types, flows, 'implementacao').map((offered) => offered.id)).toEqual([
      'web',
    ]);
    expect(typesToOffer(types, flows, 'REUNI').map((offered) => offered.id)).toEqual(['meeting']);
  });

  it('never offers a hidden type', () => {
    expect(typesToOffer(types, flows, 'antigo')).toEqual([]);
  });
});

describe('hoursSummary', () => {
  const plain = { workKind: null };
  const testing = { workKind: 'test' as const };

  it('this task counts now; the steps of the chain count before they exist', () => {
    const summary = hoursSummary({
      thisTask: { minutes: 480, isOngoing: false, ...plain },
      steps: [
        { minutes: 60, ...plain },
        { minutes: 120, ...plain },
      ],
    });

    expect(summary).toEqual({
      nowMinutes: 480,
      nextMinutes: 180,
      apartMinutes: 0,
      missingSteps: [],
    });
  });

  it('test work is summed apart, as Capacidade keeps it out of the sprint’s hours', () => {
    const summary = hoursSummary({
      thisTask: { minutes: 240, isOngoing: false, ...testing },
      steps: [
        { minutes: 60, ...plain },
        { minutes: 90, ...testing },
      ],
    });

    expect(summary).toMatchObject({ nowMinutes: 0, nextMinutes: 60, apartMinutes: 330 });
  });

  it('names each step without an estimate, this task included unless it is Contínua', () => {
    expect(
      hoursSummary({
        thisTask: { minutes: null, isOngoing: false, ...plain },
        steps: [
          { minutes: 60, ...plain },
          { minutes: null, ...plain },
        ],
      }).missingSteps,
    ).toEqual([1, 3]);
    expect(
      hoursSummary({ thisTask: { minutes: null, isOngoing: true, ...plain }, steps: [] })
        .missingSteps,
    ).toEqual([]);
  });
});
