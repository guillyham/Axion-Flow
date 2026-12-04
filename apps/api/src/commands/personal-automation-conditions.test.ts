// A rule's conditions against what a task is right now (plan 2026-12-03, batch 1): each set
// condition must hold, and an unset one (null) holds for any task.
import { newId, type PersonalAutomationConditions } from '@rr/shared';
import { conditionsMatch, type TaskFacts } from './personal-automation-conditions.js';

const ownerId = newId();
const tagId = newId();

const anyTask: PersonalAutomationConditions = {
  boardId: null,
  projectId: null,
  taskTypeId: null,
  stageId: null,
  tag: null,
  urgency: null,
  assignee: null,
  delivery: null,
};

function facts(overrides: Partial<TaskFacts> = {}): TaskFacts {
  return {
    boardId: newId(),
    projectId: null,
    typeId: null,
    stageId: newId(),
    isUrgent: false,
    isFinished: false,
    tagIds: [],
    assigneeIds: [],
    ...overrides,
  };
}

test('a rule without conditions matches any task', () => {
  expect(conditionsMatch(anyTask, facts(), ownerId)).toBe(true);
});

test('board, project, type and column must be the chosen ones', () => {
  const task = facts({ projectId: newId(), typeId: newId() });
  expect(conditionsMatch({ ...anyTask, boardId: task.boardId }, task, ownerId)).toBe(true);
  expect(conditionsMatch({ ...anyTask, boardId: newId() }, task, ownerId)).toBe(false);
  expect(conditionsMatch({ ...anyTask, projectId: task.projectId }, task, ownerId)).toBe(true);
  expect(conditionsMatch({ ...anyTask, projectId: newId() }, task, ownerId)).toBe(false);
  expect(conditionsMatch({ ...anyTask, taskTypeId: task.typeId }, task, ownerId)).toBe(true);
  expect(conditionsMatch({ ...anyTask, taskTypeId: newId() }, task, ownerId)).toBe(false);
  expect(conditionsMatch({ ...anyTask, stageId: task.stageId }, task, ownerId)).toBe(true);
  expect(conditionsMatch({ ...anyTask, stageId: newId() }, task, ownerId)).toBe(false);
});

test('a tag condition asks for the tag, or for its absence', () => {
  const tagged = facts({ tagIds: [tagId] });
  const has = { ...anyTask, tag: { tagId, presence: 'has' as const } };
  const lacks = { ...anyTask, tag: { tagId, presence: 'lacks' as const } };
  expect(conditionsMatch(has, tagged, ownerId)).toBe(true);
  expect(conditionsMatch(has, facts(), ownerId)).toBe(false);
  expect(conditionsMatch(lacks, facts(), ownerId)).toBe(true);
  expect(conditionsMatch(lacks, tagged, ownerId)).toBe(false);
});

test('urgency, the owner as assignee and open or finished read the task as it is now', () => {
  const urgentMine = facts({ isUrgent: true, assigneeIds: [ownerId] });
  expect(conditionsMatch({ ...anyTask, urgency: 'urgent' }, urgentMine, ownerId)).toBe(true);
  expect(conditionsMatch({ ...anyTask, urgency: 'not_urgent' }, urgentMine, ownerId)).toBe(false);
  expect(conditionsMatch({ ...anyTask, assignee: 'me' }, urgentMine, ownerId)).toBe(true);
  expect(conditionsMatch({ ...anyTask, assignee: 'not_me' }, urgentMine, ownerId)).toBe(false);
  expect(conditionsMatch({ ...anyTask, assignee: 'me' }, facts(), ownerId)).toBe(false);
  expect(conditionsMatch({ ...anyTask, delivery: 'open' }, facts(), ownerId)).toBe(true);
  expect(conditionsMatch({ ...anyTask, delivery: 'finished' }, facts(), ownerId)).toBe(false);
  expect(
    conditionsMatch({ ...anyTask, delivery: 'finished' }, facts({ isFinished: true }), ownerId),
  ).toBe(true);
});

test('ids match whatever their case, as everywhere else in the API', () => {
  const task = facts();
  expect(conditionsMatch({ ...anyTask, boardId: task.boardId.toLowerCase() }, task, ownerId)).toBe(
    true,
  );
});
