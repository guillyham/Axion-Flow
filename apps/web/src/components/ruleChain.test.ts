import type { ChainRuleResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { chainOfType, followupTag } from './ruleChain.js';

const rule: ChainRuleResponse = {
  triggerTypeId: 't-web',
  triggerTypeName: 'Implementação Web',
  followups: [
    {
      typeId: 't-review',
      typeName: 'Revisar o código',
      shortName: 'revisão',
      workKind: null,
      maxDurationMinutes: 60,
    },
    {
      typeId: 't-test',
      typeName: 'Testar funcionalidade',
      shortName: null,
      workKind: null,
      maxDurationMinutes: null,
    },
  ],
};

describe('chainOfType', () => {
  it('gives the follow-ups of the rule whose trigger is the chosen type', () => {
    expect(chainOfType([rule], 't-web')).toBe(rule.followups);
  });

  it('gives an empty chain for a type without a rule, and for no type at all', () => {
    expect(chainOfType([rule], 't-review')).toEqual([]);
    expect(chainOfType([rule], null)).toEqual([]);
  });
});

describe('followupTag', () => {
  it('is the short name in capitals, or the type name in capitals without one', () => {
    expect(followupTag(rule.followups[0]!)).toBe('REVISÃO');
    expect(followupTag(rule.followups[1]!)).toBe('TESTAR FUNCIONALIDADE');
  });

  it('without a short name, is [REVISÃO] or [TESTE] for review or test work (regression)', () => {
    const testing = { ...rule.followups[1]!, typeName: 'Testar funcionalidade - médio' };
    expect(followupTag({ ...testing, workKind: 'test' })).toBe('TESTE');
    expect(followupTag({ ...testing, workKind: 'review' })).toBe('REVISÃO');
    expect(followupTag({ ...testing, workKind: 'implementation' })).toBe(
      'TESTAR FUNCIONALIDADE - MÉDIO',
    );
    expect(followupTag({ ...rule.followups[0]!, workKind: 'test' })).toBe('REVISÃO');
  });
});
