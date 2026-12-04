import type { ColumnRequirementsUnmetDetails, ColumnRuleResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import i18n from '../i18n/index.js';
import {
  columnCardLine,
  columnCardTitle,
  columnDraftSummary,
  extensionsText,
  overrideQuestion,
  parseExtensions,
  refusalText,
  ruleSummary,
  skippedRuleText,
} from './columnRuleText.js';

const t = i18n.t;

const rule = (fields: Partial<ColumnRuleResponse> = {}): ColumnRuleResponse => ({
  id: 'r1',
  stageId: 's1',
  stageName: 'Entregue',
  requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
  taskTypes: null,
  ...fields,
});

const refusal = (extensions: string[][]): ColumnRequirementsUnmetDetails => ({
  stageId: 's1',
  stageName: 'Entregue',
  unmet: extensions.map((list, index) => ({
    ruleId: `r${index}`,
    requirement: { kind: 'attachment_extension', extensions: list },
  })),
  canOverride: true,
});

describe('a rule on the list', () => {
  it('names its column, what it asks for and its types', () => {
    const summary = ruleSummary(
      t,
      rule({
        taskTypes: [
          { id: 't1', name: 'Banco de dados' },
          { id: 't2', name: 'Implementação Web' },
        ],
      }),
    );

    expect(summary).toBe('Entregue · exige anexo .sql · tipos: Banco de dados, Implementação Web');
  });

  it('says every type when it is for all of them', () => {
    expect(ruleSummary(t, rule())).toBe('Entregue · exige anexo .sql · todos os tipos');
  });

  it('lists several extensions with "ou" before the last', () => {
    expect(extensionsText(t, ['.sql', '.zip', '.txt'])).toBe('.sql, .zip ou .txt');
  });
});

describe('a refused move', () => {
  it('says what to attach to enter the column', () => {
    expect(refusalText(t, refusal([['.sql']]))).toBe(
      'Para entrar em Entregue, anexe um arquivo .sql.',
    );
  });

  it('names every rule not met', () => {
    expect(refusalText(t, refusal([['.sql'], ['.pdf', '.doc']]))).toBe(
      'Para entrar em Entregue, anexe um arquivo .sql e um arquivo .pdf ou .doc.',
    );
  });

  it('asks whoever may move anyway, as a delivery or as a plain move', () => {
    const delivery = overrideQuestion(t, refusal([['.sql']]), true);
    const move = overrideQuestion(t, { ...refusal([['.sql']]), stageName: 'Revisão' }, false);

    expect(`${delivery.lack} ${delivery.question}`).toBe(
      'Esta tarefa não tem o anexo .sql exigido. Entregar mesmo assim?',
    );
    expect(move.question).toBe('Mover para Revisão mesmo assim?');
  });
});

describe('the extensions typed in the form', () => {
  it('are read with or without the dot, in any case, each once', () => {
    expect(parseExtensions('.SQL, zip  .sql;txt')).toEqual({
      extensions: ['.sql', '.zip', '.txt'],
      invalid: [],
    });
  });

  it('keep apart what is not an extension', () => {
    expect(parseExtensions('.sql, s-q-l')).toEqual({ extensions: ['.sql'], invalid: ['s-q-l'] });
  });
});

describe('a rule a copy left out', () => {
  it('names its column and what it asks for', () => {
    const rule = {
      stageName: 'Homologação',
      requirement: { kind: 'attachment_extension' as const, extensions: ['.sql'] },
    };
    expect(skippedRuleText(t, rule)).toBe('Homologação · exige anexo .sql');
  });
});

// The board's Automações shows column rules as cards and builds them in steps (owner request
// 2026-12-03, the Eu › Automações look).
describe('a column rule on its card', () => {
  it('is titled by its column and says what it asks for and for which types', () => {
    const typed = rule({ taskTypes: [{ id: 't1', name: 'Banco de dados' }] });
    expect(columnCardTitle(t, typed)).toBe('Para entrar em Entregue');
    expect(columnCardLine(t, typed)).toBe('exige anexo .sql · tipos: Banco de dados');
  });
});

describe('a column rule in Em resumo', () => {
  const stages = [{ id: 's1', name: 'Entregue' }];
  const types = [{ id: 't1', name: 'Banco de dados' }];

  it('reads as a sentence once every part is there', () => {
    const summary = columnDraftSummary(
      t,
      {
        stageId: 's1',
        kind: 'attachment_extension',
        requiredText: '',
        extensionsText: '.sql, .zip',
        isForEveryType: false,
        typeIds: ['t1'],
      },
      stages,
      types,
    );
    expect(summary).toEqual({
      when: 'uma tarefa for entrar em Entregue',
      onlyIf: 'se for do tipo Banco de dados',
      then: 'ela precisa ter anexo .sql ou .zip',
    });
  });

  it('holds a place for what is not chosen yet', () => {
    const summary = columnDraftSummary(
      t,
      {
        stageId: '',
        kind: 'description_text',
        requiredText: '',
        extensionsText: '',
        isForEveryType: true,
        typeIds: [],
      },
      stages,
      types,
    );
    expect(summary).toEqual({
      when: 'uma tarefa for entrar em …',
      onlyIf: null,
      then: 'ela precisa ter texto “…” na descrição',
    });
  });
});
