import type { PersonalAutomationStats } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import i18n from '../../i18n/index.js';
import { runLine, simulationLines, skipReasonText } from './runText.js';

const t = i18n.t;

const stats = (fields: Partial<PersonalAutomationStats> = {}): PersonalAutomationStats => ({
  runsLast30Days: 0,
  lastRanAt: null,
  lastTaskNumber: null,
  problemsLast30Days: 0,
  lastProblem: null,
  ...fields,
});

describe('the run line on a card', () => {
  it('counts the runs of the last 30 days', () => {
    const ran = stats({ runsLast30Days: 34, lastRanAt: '2026-12-02T10:00:00.000Z' });
    expect(runLine(t, true, ran)).toEqual({ text: '34 vezes em 30 dias', problem: null });
    expect(runLine(t, true, stats({ runsLast30Days: 1, lastRanAt: ran.lastRanAt })).text).toBe(
      '1 vez em 30 dias',
    );
  });

  it('tells a rule that never ran from one that ran longer ago', () => {
    expect(runLine(t, true, stats()).text).toBe('Nova, ainda não rodou');
    expect(runLine(t, true, stats({ lastRanAt: '2026-10-01T10:00:00.000Z' })).text).toBe(
      'Não rodou nos últimos 30 dias',
    );
  });

  it('says a rule is off before anything else', () => {
    expect(runLine(t, false, stats({ runsLast30Days: 3 })).text).toBe('Desligada');
  });

  it('adds the runs that could not act, with the latest reason and task', () => {
    const line = runLine(
      t,
      true,
      stats({
        runsLast30Days: 3,
        lastRanAt: '2026-12-02T10:00:00.000Z',
        problemsLast30Days: 1,
        lastProblem: {
          reason: 'not_allowed',
          taskNumber: 64181,
          at: '2026-12-02T10:00:00.000Z',
        },
      }),
    );
    expect(line).toEqual({
      text: '3 vezes em 30 dias',
      problem: {
        text: '1 não pôde agir',
        detail: 'Última vez, na #64181: você não tem permissão para isso',
      },
    });
  });

  it('reads an unknown reason as a failure', () => {
    expect(skipReasonText(t, 'something_new')).toBe('algo deu errado ao agir');
  });
});

describe('the Simular result', () => {
  it('says whether the conditions match, then what each action would do', () => {
    const lines = simulationLines(t, {
      conditionsMatch: true,
      actions: [
        { position: 0, kind: 'set_urgent', outcome: 'would_change', reason: null },
        { position: 1, kind: 'follow', outcome: 'no_change', reason: null },
        { position: 2, kind: 'move_to_stage', outcome: 'skipped', reason: 'column_rules' },
      ],
    });
    expect(lines).toEqual([
      { mark: 'yes', text: 'As condições batem.' },
      { mark: 'yes', text: 'Marcar como urgente: mudaria a tarefa.' },
      { mark: 'no', text: 'Seguir a tarefa: nada muda.' },
      {
        mark: 'no',
        text: 'Mover para a coluna: não agiria, as regras da coluna não deixaram.',
      },
    ]);
  });

  it('stops at the conditions when they do not match', () => {
    expect(simulationLines(t, { conditionsMatch: false, actions: [] })).toEqual([
      { mark: 'no', text: 'As condições não batem: a regra não agiria nesta tarefa.' },
    ]);
  });
});
