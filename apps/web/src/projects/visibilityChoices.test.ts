// The rules of a project's Visibilidade: who can be chosen, and what Salvar sends.
import { describe, expect, test } from 'vitest';
import type { TeamResponse, UserResponse } from '@rr/shared';
import { peopleSides, teamSides, visibilityChoices } from './visibilityChoices.js';

const person = (id: string, name: string, extra: Partial<UserResponse> = {}) =>
  ({ id, name, role: 'member', isActive: true, ...extra }) as UserResponse;
const team = (id: string, name: string, extra: Partial<TeamResponse> = {}) =>
  ({ id, name, isArchived: false, ...extra }) as TeamResponse;

const restricted = { isVisibleToEveryone: false, viewerUserIds: ['B'], viewerTeamIds: ['T1'] };

describe('visibilityChoices', () => {
  test('nothing changed sends nothing, whatever the order of the ids', () => {
    const current = { ...restricted, viewerUserIds: ['A', 'B'] };

    expect(visibilityChoices(current, { ...current, viewerUserIds: ['B', 'A'] })).toEqual({});
  });

  test('restricting a project sends the choice and both lists that differ', () => {
    const current = { isVisibleToEveryone: true, viewerUserIds: [], viewerTeamIds: [] };

    expect(visibilityChoices(current, restricted)).toEqual({
      isVisibleToEveryone: false,
      viewerUserIds: ['B'],
      viewerTeamIds: ['T1'],
    });
  });

  test('opening it to everyone again sends only that, the lists stay stored', () => {
    const wanted = { ...restricted, isVisibleToEveryone: true, viewerUserIds: [] };

    expect(visibilityChoices(restricted, wanted)).toEqual({ isVisibleToEveryone: true });
  });
});

describe('peopleSides', () => {
  test('offers active people who are not guests; the chosen are listed even when inactive', () => {
    const users = [
      person('A', 'Ana'),
      person('B', 'Bia', { isActive: false }),
      person('G', 'Gil', { role: 'guest' }),
      person('C', 'Caio'),
    ];

    const sides = peopleSides(users, ['B']);

    expect(sides.outside.map((item) => item.label)).toEqual(['Ana', 'Caio']);
    expect(sides.inside.map((item) => item.label)).toEqual(['Bia']);
  });
});

describe('teamSides', () => {
  test('archived teams are offered only while chosen', () => {
    const teams = [team('T1', 'Zeladores'), team('T2', 'Arquivo', { isArchived: true })];

    expect(teamSides(teams, []).outside.map((item) => item.id)).toEqual(['T1']);
    expect(teamSides(teams, ['T2']).inside.map((item) => item.id)).toEqual(['T2']);
  });
});
