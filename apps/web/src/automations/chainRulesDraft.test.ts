import type { ChainRuleResponse, TaskTypeResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  addRule,
  addStep,
  draftsFromRules,
  emptyRule,
  hasChanges,
  isSameRule,
  moveStep,
  putBody,
  removeRule,
  removeStep,
  savedRulesWith,
  savedRulesWithout,
  stepTypesFor,
  triggerTypesLeft,
  updateStep,
  withTrigger,
  type RuleDraft,
} from './chainRulesDraft.js';

function type(id: string, name: string, isHidden = false): TaskTypeResponse {
  return {
    id,
    name,
    shortName: null,
    color: null,
    isChainable: false,
    isHidden,
    standardEffortMinutes: null,
    workKind: null,
  };
}
const web = type('t-web', 'Implementação Web');
const review = type('t-review', 'Revisar o código');
const testing = type('t-test', 'Testar funcionalidade');
const bug = type('t-bug', 'Bug');
const types = [bug, web, review, testing];

const savedRule: ChainRuleResponse = {
  triggerTypeId: 't-web',
  triggerTypeName: 'Implementação Web',
  followups: [
    {
      typeId: 't-review',
      typeName: 'Revisar o código',
      shortName: null,
      workKind: null,
      maxDurationMinutes: 90,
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

describe('draftsFromRules', () => {
  it('turns each saved rule into an editable one, durations written as people type them', () => {
    const [draft] = draftsFromRules([savedRule]);
    expect(draft!.triggerTypeId).toBe('t-web');
    expect(draft!.steps.map((step) => [step.typeId, step.duration])).toEqual([
      ['t-review', '1h30'],
      ['t-test', ''],
    ]);
  });
});

describe('addRule', () => {
  it('starts the new rule with the first type that can follow it', () => {
    const drafts = addRule([], 't-web', types);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.steps.map((step) => step.typeId)).toEqual(['t-bug']);
  });
});

describe('triggerTypesLeft', () => {
  it('offers only types that have no rule yet', () => {
    const drafts = draftsFromRules([savedRule]);
    expect(triggerTypesLeft(drafts, types).map((item) => item.id)).toEqual([
      't-bug',
      't-review',
      't-test',
    ]);
  });

  it('leaves out hidden (archived) types', () => {
    const old = type('t-old', 'Antigo', true);
    expect(triggerTypesLeft([], [...types, old]).map((item) => item.id)).not.toContain('t-old');
  });
});

describe('stepTypesFor', () => {
  it('leaves out the trigger and the types already in the chain, except the step’s own', () => {
    const [draft] = draftsFromRules([savedRule]);
    const ownStep = draft!.steps[0]!;
    expect(stepTypesFor(draft!, types, ownStep.typeId).map((item) => item.id)).toEqual([
      't-bug',
      't-review',
    ]);
    expect(stepTypesFor(draft!, types).map((item) => item.id)).toEqual(['t-bug']);
  });

  it('leaves out hidden types, except the one the step already has', () => {
    const [draft] = draftsFromRules([savedRule]);
    const hiddenReview = type('t-review', 'Revisar o código', true);
    const withHidden = [bug, web, hiddenReview, testing];
    expect(stepTypesFor(draft!, withHidden, 't-review').map((item) => item.id)).toEqual([
      't-bug',
      't-review',
    ]);
    const old = type('t-old', 'Antigo', true);
    expect(stepTypesFor(draft!, [...types, old]).map((item) => item.id)).toEqual(['t-bug']);
  });
});

describe('editing steps', () => {
  const [draft] = draftsFromRules([savedRule]);
  const rule = draft!;

  it('adds the next free type at the end', () => {
    expect(addStep(rule, types).steps.map((step) => step.typeId)).toEqual([
      't-review',
      't-test',
      't-bug',
    ]);
  });

  it('moves a step up or down, and not past either end', () => {
    expect(moveStep(rule, 1, -1).steps.map((step) => step.typeId)).toEqual(['t-test', 't-review']);
    expect(moveStep(rule, 0, -1)).toBe(rule);
    expect(moveStep(rule, 1, 1)).toBe(rule);
  });

  it('removes a step and changes one', () => {
    const second = rule.steps[1]!;
    expect(removeStep(rule, second.key).steps).toHaveLength(1);
    const changed = updateStep(rule, second.key, { duration: '2h' });
    expect(changed.steps[1]!.duration).toBe('2h');
  });

  it('removes a whole rule', () => {
    expect(removeRule([rule], rule.key)).toEqual([]);
  });
});

describe('putBody', () => {
  it('sends every rule with its steps in order and durations in minutes', () => {
    const drafts = draftsFromRules([savedRule]);
    expect(putBody(drafts)).toEqual({
      ok: true,
      body: {
        rules: [
          {
            triggerTypeId: 't-web',
            followups: [
              { typeId: 't-review', maxDurationMinutes: 90 },
              { typeId: 't-test', maxDurationMinutes: null },
            ],
          },
        ],
      },
    });
  });

  it('names the step whose duration cannot be read', () => {
    const [rule] = draftsFromRules([savedRule]);
    const step = rule!.steps[0]!;
    const drafts: RuleDraft[] = [updateStep(rule!, step.key, { duration: 'logo' })];
    expect(putBody(drafts)).toEqual({ ok: false, invalidStepKey: step.key });
  });
});

describe('hasChanges', () => {
  it('is false for the saved rules as loaded, and true once a step changes', () => {
    const drafts = draftsFromRules([savedRule]);
    expect(hasChanges(drafts, [savedRule])).toBe(false);
    const step = drafts[0]!.steps[0]!;
    const edited = [updateStep(drafts[0]!, step.key, { duration: '2h' })];
    expect(hasChanges(edited, [savedRule])).toBe(true);
  });

  it('counts a duration that cannot be read yet as a change', () => {
    const drafts = draftsFromRules([savedRule]);
    const step = drafts[0]!.steps[0]!;
    expect(hasChanges([updateStep(drafts[0]!, step.key, { duration: '1h3x' })], [savedRule])).toBe(
      true,
    );
  });
});

// The board's Automações edits one rule at a time (owner request 2026-12-03, the Eu › Automações
// look): the rest of the board's rules go back to the server as they are saved.
describe('one rule at a time', () => {
  const bugRule: ChainRuleResponse = {
    triggerTypeId: 't-bug',
    triggerTypeName: 'Bug',
    followups: [
      {
        typeId: 't-test',
        typeName: 'Testar funcionalidade',
        shortName: null,
        workKind: null,
        maxDurationMinutes: 60,
      },
    ],
  };

  it('starts a new rule with no type and no follow-up', () => {
    expect(emptyRule()).toMatchObject({ triggerTypeId: '', steps: [] });
  });

  it('gives a new rule its first follow-up once its type is picked', () => {
    const rule = withTrigger(emptyRule(), 't-web', types);
    expect(rule.triggerTypeId).toBe('t-web');
    expect(rule.steps.map((step) => step.typeId)).toEqual(['t-bug']);
  });

  it('drops a follow-up of the type that now starts the rule, keeping the others', () => {
    const [rule] = draftsFromRules([savedRule]);
    const changed = withTrigger(rule!, 't-review', types);
    expect(changed.steps.map((step) => step.typeId)).toEqual(['t-test']);
  });

  it('tells a rule as saved from one with a step changed', () => {
    const [rule] = draftsFromRules([savedRule]);
    const [again] = draftsFromRules([savedRule]);
    expect(isSameRule(rule!, again!)).toBe(true);
    const step = rule!.steps[0]!;
    expect(isSameRule(rule!, updateStep(rule!, step.key, { duration: '2h' }))).toBe(false);
  });

  it('sends the other saved rules unchanged and this one in place of its old self', () => {
    const [rule] = draftsFromRules([savedRule]);
    const step = rule!.steps[0]!;
    const edited = updateStep(rule!, step.key, { duration: '2h' });
    const result = putBody(savedRulesWith([bugRule, savedRule], 't-web', edited));
    expect(result).toEqual({
      ok: true,
      body: {
        rules: [
          { triggerTypeId: 't-bug', followups: [{ typeId: 't-test', maxDurationMinutes: 60 }] },
          {
            triggerTypeId: 't-web',
            followups: [
              { typeId: 't-review', maxDurationMinutes: 120 },
              { typeId: 't-test', maxDurationMinutes: null },
            ],
          },
        ],
      },
    });
  });

  it('adds a new rule after the saved ones', () => {
    const rule = withTrigger(emptyRule(), 't-web', types);
    const sent = savedRulesWith([bugRule], null, rule);
    expect(sent.map((each) => each.triggerTypeId)).toEqual(['t-bug', 't-web']);
  });

  it('leaves a rule out to delete it', () => {
    const sent = savedRulesWithout([bugRule, savedRule], 't-bug');
    expect(sent.map((each) => each.triggerTypeId)).toEqual(['t-web']);
  });
});
