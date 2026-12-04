import type { TaskTypeResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import i18n from '../i18n/index.js';
import { chainCardLine, chainSummary } from './chainRuleText.js';
import type { RuleDraft } from './chainRulesDraft.js';

const t = i18n.t;

function type(id: string, name: string): TaskTypeResponse {
  return {
    id,
    name,
    shortName: null,
    color: null,
    isChainable: false,
    isHidden: false,
    standardEffortMinutes: null,
    workKind: null,
  };
}
const types = [
  type('t-web', 'Implementação Web'),
  type('t-review', 'Revisar o código'),
  type('t-test', 'Testar funcionalidade'),
];

const rule: RuleDraft = {
  key: 'r',
  triggerTypeId: 't-web',
  steps: [
    { key: 's1', typeId: 't-review', duration: '2h' },
    { key: 's2', typeId: 't-test', duration: '' },
  ],
};

describe('a chain rule on its card', () => {
  it('lists the follow-ups in order, with the most each may take', () => {
    expect(chainCardLine(t, rule, types)).toBe('Revisar o código (até 2h) → Testar funcionalidade');
  });
});

describe('a chain rule in Em resumo', () => {
  it('says when it starts and what follows, in order', () => {
    expect(chainSummary(t, rule, types)).toEqual({
      when: 'é criada neste quadro uma tarefa do tipo Implementação Web',
      then: 'ela recebe as tarefas seguintes Revisar o código (até 2h) e Testar funcionalidade, nesta ordem',
    });
  });

  it('holds a place for the type until one is picked', () => {
    expect(chainSummary(t, { key: 'n', triggerTypeId: '', steps: [] }, types)).toEqual({
      when: 'é criada neste quadro uma tarefa do tipo …',
      then: 'ela recebe as tarefas seguintes …, nesta ordem',
    });
  });
});
