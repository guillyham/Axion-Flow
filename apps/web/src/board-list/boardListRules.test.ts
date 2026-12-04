import type { TeamResponse, UserResponse } from '@rr/shared';
import {
  boardDeletion,
  canCreateBoards,
  isLastAdmin,
  peopleToOffer,
  sprintDatesInOrder,
  teamChoices,
} from './boardListRules.js';

function user(id: string, name: string, isActive = true): UserResponse {
  return { id, name, isActive } as UserResponse;
}

test('Novo quadro follows the profile’s "Criar quadros" switch (boards.create)', () => {
  const withSwitches = (...permissions: string[]) =>
    ({ profile: { permissions } }) as unknown as Parameters<typeof canCreateBoards>[0];

  expect(canCreateBoards(withSwitches('boards.create', 'tasks.create'))).toBe(true);
  expect(canCreateBoards(withSwitches('tasks.create'))).toBe(false);
});

test('Datas do sprint saves either day alone, or an end on or after the start', () => {
  expect(sprintDatesInOrder('2026-11-03', '2026-11-14')).toBe(true);
  expect(sprintDatesInOrder('2026-11-03', '2026-11-03')).toBe(true);
  expect(sprintDatesInOrder('2026-11-03', '')).toBe(true);
  expect(sprintDatesInOrder('', '2026-11-14')).toBe(true);
  expect(sprintDatesInOrder('2026-11-14', '2026-11-03')).toBe(false);
});

test('only a board known to have no tasks can be deleted', () => {
  expect(boardDeletion({ hasTasks: false })).toBe('allowed');
  expect(boardDeletion({ hasTasks: true })).toBe('has_tasks');
  expect(boardDeletion({})).toBe('has_tasks');
});

test('the people offered are the active ones not listed yet, by name', () => {
  const users = [
    user('c', 'Célia'),
    user('a', 'Ana'),
    user('b', 'Bruno', false),
    user('d', 'Davi'),
  ];

  expect(peopleToOffer(users, ['d']).map((person) => person.name)).toEqual(['Ana', 'Célia']);
});

test('the only admin of a board is its last admin; one of two is not', () => {
  const alone = [
    { userId: 'a', isAdmin: true },
    { userId: 'b', isAdmin: false },
  ];
  const two = [...alone, { userId: 'c', isAdmin: true }];

  expect(isLastAdmin(alone, alone[0]!)).toBe(true);
  expect(isLastAdmin(alone, alone[1]!)).toBe(false);
  expect(isLastAdmin(two, two[0]!)).toBe(false);
});

function team(id: string, name: string, state: Partial<TeamResponse> = {}): TeamResponse {
  return { id, name, isArchived: false, isLocked: false, ...state } as TeamResponse;
}

test('the team ticks offer the active teams by name, plus an archived one still ticked', () => {
  const teams = [
    team('w', 'Web Design'),
    team('a', 'Antiga', { isArchived: true }),
    team('q', 'Qualidade'),
    team('x', 'Extinta', { isArchived: true }),
  ];

  const choices = teamChoices(teams, ['x']);

  expect(choices.map((choice) => [choice.team.name, choice.isTicked])).toEqual([
    ['Extinta', true],
    ['Qualidade', false],
    ['Web Design', false],
  ]);
});

test('a locked team can be unticked but not ticked: it takes no new board', () => {
  const teams = [
    team('l', 'Trancada', { isLocked: true }),
    team('m', 'Mobile', { isLocked: true }),
  ];

  const choices = teamChoices(teams, ['m']);

  expect(choices.map((choice) => [choice.team.name, choice.canToggle])).toEqual([
    ['Mobile', true],
    ['Trancada', false],
  ]);
});
