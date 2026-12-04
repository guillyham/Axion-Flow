import type { BoardAutomationPreviewResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import i18n from '../../i18n/index.js';
import { emptyDraft, type CrossBoardDraft } from './crossBoardDraft.js';
import {
  cardLine,
  runLine,
  simulationLines,
  summaryParts,
  targetText,
  type CrossBoardNames,
  type SimulationLine,
} from './crossBoardText.js';

const t = i18n.t;
const names: CrossBoardNames = {
  stage: (id) => ({ s1: 'Entregue', s2: 'Confirmado' })[id],
  type: (id) =>
    ({ spec: 'Especificação', web: 'Implementação Web', bug: 'Bug', fix: 'Correção' })[id],
  board: (id) => ({ b1: 'Sustentação' })[id],
};
const sprintRule: CrossBoardDraft = {
  ...emptyDraft('Sprint'),
  name: 'Especificação pronta → Sprint',
  triggerStageId: 's1',
  taskTypeId: 'spec',
  createdTypeId: 'web',
};
const sprint161 = {
  id: 'b161',
  name: 'Sprint 161',
  sprintStartsOn: '2026-12-01',
  sprintEndsOn: '2026-12-12',
};
const noRuns = {
  runsLast30Days: 0,
  missingEstimatesLast30Days: 0,
  problemsLast30Days: 0,
  lastProblem: null,
};

const lineText = (line: SimulationLine) => line.parts.map((part) => part.text).join('');

describe('the cross-board rule in words', () => {
  it('says on its card where a task goes when it enters which column', () => {
    expect(cardLine(t, { ...sprintRule, taskTypeId: null }, names)).toBe(
      'Entrar em Entregue → criar Implementação Web na sprint atual',
    );
    const toBoard = {
      ...sprintRule,
      triggerStageId: 's2',
      taskTypeId: 'bug',
      createdTypeId: 'fix',
      targetMode: 'fixed_board' as const,
      targetBoardId: 'b1',
    };
    expect(cardLine(t, toBoard, names)).toBe(
      'Entrar em Confirmado, tipo Bug → criar Correção no quadro Sustentação',
    );
  });

  it('names today’s sprint with its days', () => {
    expect(targetText(sprint161)).toBe('Sprint 161 · 01/12 a 12/12');
    expect(targetText({ ...sprint161, name: 'Sustentação', sprintEndsOn: null })).toBe(
      'Sustentação',
    );
  });

  it('sums the rule up, with today’s sprint when there is one', () => {
    expect(summaryParts(t, sprintRule, names, sprint161)).toEqual({
      when: 'uma tarefa do tipo Especificação entrar em Entregue',
      then: 'criar uma Implementação Web com o mesmo título na sprint atual (hoje, Sprint 161), ligada à de origem, com as estimativas que a planning anotou no Planejamento da tarefa de origem',
    });
    expect(summaryParts(t, sprintRule, names, null).then).toContain(
      'na sprint atual dos quadros Sprint',
    );
  });

  it('counts its runs, those missing an estimate and those that created nothing', () => {
    expect(runLine(t, true, noRuns)).toEqual({
      text: 'Nova, ainda não rodou',
      missing: null,
      problem: null,
    });
    const busy = {
      runsLast30Days: 12,
      missingEstimatesLast30Days: 2,
      problemsLast30Days: 1,
      lastProblem: {
        reason: 'no_target_board' as const,
        taskNumber: 64000,
        at: '2026-12-02T10:00:00Z',
      },
    };
    expect(runLine(t, true, busy)).toEqual({
      text: '12 vezes em 30 dias',
      missing: '2 sem estimativa',
      problem: {
        text: '1 não criou',
        detail: 'Última vez, na #64000: nenhum quadro de destino hoje',
      },
    });
    expect(runLine(t, false, busy).text).toBe('Desligada');
  });
});

describe('Simular', () => {
  const preview = (task: Partial<NonNullable<BoardAutomationPreviewResponse['task']>>) => ({
    target: sprint161,
    targetStageName: 'Backlog',
    rows: [
      {
        typeId: 'web',
        typeName: 'Implementação Web',
        role: 'created' as const,
        estimateMinutes: 120,
      },
      {
        typeId: 'rev',
        typeName: 'Revisar o código',
        role: 'followup' as const,
        estimateMinutes: 60,
      },
      {
        typeId: 'tst',
        typeName: 'Testar funcionalidade',
        role: 'followup' as const,
        estimateMinutes: null,
      },
    ],
    task: {
      number: 64000,
      title: 'Cadastro de lembretes',
      conditionsMatch: true,
      wouldCreate: true,
      reason: null,
      ...task,
    },
  });

  it('says what it would create, with the hours, and which follow-up lacks them', () => {
    const lines = simulationLines(t, preview({}));
    expect(lines.map(lineText)).toEqual([
      'As condições batem.',
      'Criaria “Cadastro de lembretes” em Sprint 161, coluna Backlog, estimativa 2h.',
      'Seguintes: Revisar o código 1h, Testar funcionalidade sem estimativa: falta no Planejamento.',
    ]);
    expect(lines[2]!.parts.filter((part) => part.isWarning).map((part) => part.text)).toEqual([
      'Testar funcionalidade sem estimativa: falta no Planejamento',
    ]);
  });

  it('says why it would create nothing, or that the conditions do not match', () => {
    const skipped = simulationLines(t, preview({ wouldCreate: false, reason: 'missing_estimate' }));
    expect(skipped.map(lineText)).toEqual([
      'As condições batem.',
      'Não criaria: falta estimativa no Planejamento.',
    ]);
    expect(simulationLines(t, preview({ conditionsMatch: false })).map(lineText)).toEqual([
      'As condições não batem: a regra não agiria nesta tarefa.',
    ]);
  });
});
