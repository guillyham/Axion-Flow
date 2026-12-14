// New-task follow-ups keep editable titles and durations in the creation request.
import { expect, test } from 'vitest';
import { canSave, createBody, emptyForm } from './newTaskForm.js';
import { defaultFollowupTitle, parseFollowupDuration } from './ruleChain.js';

const chain = [
  {
    typeId: 'review',
    typeName: 'Review',
    shortName: 'REVISAR',
    workKind: null,
    maxDurationMinutes: 60,
  },
];

test('an untouched follow-up title is not sent, so the server writes it with the main task number', () => {
  const form = {
    ...emptyForm({ boardId: 'board' }),
    projectId: 'project',
    title: 'Ship it',
    usesChainRule: true,
  };

  expect(createBody(form, undefined, chain).followupDetails).toEqual([
    { typeId: 'review', maxDurationMinutes: 60 },
  ]);
  // What the form shows meanwhile: the main task's number exists only once it is created.
  expect(defaultFollowupTitle(chain[0]!, 'Ship it', 'nº')).toBe('[REVISAR] nº - Ship it');
});

test('typed follow-up titles and durations are sent', () => {
  const form = {
    ...emptyForm({ boardId: 'board' }),
    projectId: 'project',
    title: 'Changed',
    usesChainRule: true,
    followupDetails: { review: { title: 'Read carefully', maxDurationMinutes: 95 } },
  };

  expect(createBody(form, undefined, chain).followupDetails).toEqual([
    { typeId: 'review', title: 'Read carefully', maxDurationMinutes: 95 },
  ]);
  expect(
    createBody({ ...form, usesChainRule: false }, undefined, chain).followupDetails,
  ).toBeUndefined();
});

test('a default title strips the prefixes of a main task that is itself a follow-up', () => {
  expect(defaultFollowupTitle(chain[0]!, '[TESTE] 12 - [TESTE] 12 - Ship it', 'nº')).toBe(
    '[REVISAR] nº - Ship it',
  );
});

test('follow-up hours and minutes survive creation without losing the typed text', () => {
  const form = {
    ...emptyForm({ boardId: 'board' }),
    projectId: 'project',
    title: 'Ship',
    typeId: 'type',
    usesChainRule: true,
    followupDetails: { review: { durationText: '2:30' } },
  };
  expect(canSave(form)).toBe(true);
  expect(createBody(form, undefined, chain).followupDetails).toEqual([
    { typeId: 'review', maxDurationMinutes: 150 },
  ]);
  expect(canSave({ ...form, followupDetails: { review: { durationText: '2:99' } } })).toBe(false);
  expect(
    createBody({ ...form, followupDetails: { review: { durationText: '' } } }, undefined, chain)
      .followupDetails,
  ).toEqual([{ typeId: 'review', maxDurationMinutes: null }]);
});

test('follow-up duration formatting retains the existing one-year limit', () => {
  expect(parseFollowupDuration('8760:00')).toBe(525600);
  expect(parseFollowupDuration('8760:01')).toBe('invalid');
});

test('the person picked for a step goes with it; a step left to nobody sends no person', () => {
  const twoSteps = [
    ...chain,
    {
      typeId: 'test',
      typeName: 'Teste',
      shortName: null,
      workKind: null,
      maxDurationMinutes: null,
    },
  ];
  const form = {
    ...emptyForm({ boardId: 'board' }),
    projectId: 'project',
    title: 'Ship',
    typeId: 'type',
    usesChainRule: true,
    followupDetails: {
      review: { plannedAssigneeId: 'user-ana' },
      test: { plannedAssigneeId: null },
    },
  };

  expect(createBody(form, undefined, twoSteps).followupDetails).toEqual([
    { typeId: 'review', maxDurationMinutes: 60, plannedAssigneeId: 'user-ana' },
    { typeId: 'test', maxDurationMinutes: null },
  ]);
});
