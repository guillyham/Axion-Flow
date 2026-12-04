import type { TaskFilterOptions } from '@rr/shared';
import { expect, test } from 'vitest';
import { filterChoiceNames } from './filterChoiceNames.js';

const t = (key: string) => `<${key}>`;
const ME = 'me-id';

function options(changes: Partial<TaskFilterOptions>): TaskFilterOptions {
  return {
    boardIds: [],
    assigneeIds: [],
    creatorIds: [],
    followerIds: [],
    projectIds: [],
    clientIds: [],
    typeIds: [],
    tagIds: [],
    stageIds: [],
    urgentValues: [],
    ...changes,
  };
}

// Regression: task filters keep locked boards selectable (their old work must stay reachable) and
// name the lock, including a team lock. The marker was lost when the shared filter panel replaced
// the Eu board filter.
test('a locked board stays a choice and says it is locked', () => {
  const choices = filterChoiceNames(
    options({
      boardIds: [
        { id: 'open', name: 'Aberto', isLocked: false },
        { id: 'locked', name: 'Fechado', isLocked: true },
      ],
    }),
    { t, meId: ME },
  );
  expect(choices.boardIds).toEqual([
    { id: 'open', name: 'Aberto' },
    { id: 'locked', name: 'Fechado (<boardList.locked>)' },
  ]);
});

test('the person using the screen reads as "me" in the people fields', () => {
  const people = [
    { id: ME, name: 'Ana' },
    { id: 'other', name: 'Bia' },
  ];
  const choices = filterChoiceNames(
    options({ assigneeIds: people, creatorIds: people, followerIds: people }),
    { t, meId: ME },
  );
  for (const field of ['assigneeIds', 'creatorIds', 'followerIds'] as const) {
    expect(choices[field]).toEqual([
      { id: ME, name: '<filters.me>' },
      { id: 'other', name: 'Bia' },
    ]);
  }
});

test('urgency reads as yes or no, and other fields keep their names', () => {
  const choices = filterChoiceNames(
    options({
      urgentValues: [
        { id: 'true', name: 'true' },
        { id: 'false', name: 'false' },
      ],
      tagIds: [{ id: 'tag', name: 'Financeiro' }],
    }),
    { t, meId: null },
  );
  expect(choices.urgentValues).toEqual([
    { id: 'true', name: '<filters.urgentYes>' },
    { id: 'false', name: '<filters.urgentNo>' },
  ]);
  expect(choices.tagIds).toEqual([{ id: 'tag', name: 'Financeiro' }]);
});
