// How a board's chain rule and what a person planned on one task come together
// (chain-rule-merge.ts): the rule decides the steps, the task keeps what was decided on it.
import { expect, test } from 'vitest';
import { stepsUnderRule, type RoundStep, type RuleForTask } from './chain-rule-merge.js';

/** A rule of these steps, and the limits it gave before ("Revisar": 60 in an older version). */
function rule(
  steps: [typeId: string, limit: number | null][],
  olderLimits: [typeId: string, limit: number | null][] = [],
): RuleForTask {
  const limitsGiven = new Map<string, Set<number | null>>();
  for (const [typeId, limit] of [...steps, ...olderLimits]) {
    limitsGiven.set(typeId, (limitsGiven.get(typeId) ?? new Set()).add(limit));
  }
  return {
    steps: steps.map(([typeId, maxDurationMinutes]) => ({ typeId, maxDurationMinutes })),
    limitsGiven,
  };
}

const step = (typeId: string, extra: Partial<RoundStep> = {}): RoundStep => ({
  typeId,
  maxDurationMinutes: null,
  plannedTitle: null,
  plannedAssigneeId: null,
  isOngoing: false,
  createdTaskId: null,
  ...extra,
});

const pending = (typeId: string, maxDurationMinutes: number | null = null, isOngoing = false) => ({
  typeId,
  maxDurationMinutes,
  isOngoing,
});

test('the steps still to be created become the rule’s, in its order', () => {
  const steps = stepsUnderRule(
    [step('REVIEW'), step('TEST')],
    rule(
      [
        ['TEST', null],
        ['DEPLOY', 30],
      ],
      [['REVIEW', null]],
    ),
  );

  expect(steps).toEqual([pending('TEST'), pending('DEPLOY', 30)]);
});

test('a step created already is not repeated, wherever the rule puts it', () => {
  const steps = stepsUnderRule(
    [step('REVIEW', { createdTaskId: 'TASK' }), step('TEST')],
    rule([
      ['TEST', null],
      ['REVIEW', null],
      ['DEPLOY', null],
    ]),
  );

  expect(steps).toEqual([pending('TEST'), pending('DEPLOY')]);
});

test('a limit the rule gave follows the rule; one set on the task stays', () => {
  const steps = stepsUnderRule(
    [step('REVIEW', { maxDurationMinutes: 60 }), step('TEST', { maxDurationMinutes: 45 })],
    rule(
      [
        ['REVIEW', 90],
        ['TEST', 90],
      ],
      [
        ['REVIEW', 60],
        ['TEST', 60],
      ],
    ),
  );

  expect(steps).toEqual([pending('REVIEW', 90), pending('TEST', 45)]);
});

test('a Contínua step stays Contínua, without a limit', () => {
  const steps = stepsUnderRule([step('REVIEW', { isOngoing: true })], rule([['REVIEW', 90]]));

  expect(steps).toEqual([pending('REVIEW', null, true)]);
});

test('a step the rule no longer has stays, last, when somebody planned it on the task', () => {
  const steps = stepsUnderRule(
    [
      step('REVIEW', { plannedAssigneeId: 'ANA' }),
      step('TITLED', { plannedTitle: 'Conferir textos' }),
      step('LIMITED', { maxDurationMinutes: 45 }),
      step('PLAIN', { maxDurationMinutes: 60 }),
    ],
    rule(
      [['TEST', null]],
      [
        ['REVIEW', null],
        ['TITLED', null],
        ['LIMITED', 60],
        ['PLAIN', 60],
      ],
    ),
  );

  expect(steps.map((each) => each.typeId)).toEqual(['TEST', 'REVIEW', 'TITLED', 'LIMITED']);
});

test('without a rule any more, only the steps planned on the task are left', () => {
  const steps = stepsUnderRule(
    [step('REVIEW'), step('TEST', { plannedAssigneeId: 'ANA' })],
    rule(
      [],
      [
        ['REVIEW', null],
        ['TEST', null],
      ],
    ),
  );

  expect(steps.map((each) => each.typeId)).toEqual(['TEST']);
});
