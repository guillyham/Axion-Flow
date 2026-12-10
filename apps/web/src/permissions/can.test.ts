import type { BoardDetailResponse, PermissionKey, PermissionReach } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import type { Me } from '../api.js';
import { can, canAny, canOnBoard, canOnPerson, reachOf } from './can.js';

function me(
  permissions: PermissionKey[],
  reaches: Partial<Record<PermissionKey, PermissionReach>> = {},
): Me {
  return {
    id: 'ana',
    name: 'Ana',
    username: 'ana',
    email: null,
    role: 'member',
    profile: { id: 'perfil', name: 'Perfil', isAdministrator: false, permissions, reaches },
    preferences: {} as Me['preferences'],
    photoUrl: null,
    setupAccountExists: false,
    isSetupAccount: false,
    mustChangePassword: false,
  };
}

describe('can', () => {
  it('is true only for the switches the person’s profile has on', () => {
    const person = me(['tasks.create']);
    expect(can(person, 'tasks.create')).toBe(true);
    expect(can(person, 'tasks.delete')).toBe(false);
  });

  it('does not go by role: an admin whose profile lacks the switch may not', () => {
    expect(can({ ...me([]), role: 'admin' }, 'tasks.create')).toBe(false);
  });
});

describe('reachOf', () => {
  it('is how far a switch that is on reaches, and null when it is off or has no reach', () => {
    const person = me(['tasks.delete', 'tasks.create'], { 'tasks.delete': 'own' });
    expect(reachOf(person, 'tasks.delete')).toBe('own');
    expect(reachOf(person, 'tasks.create')).toBeNull();
    expect(reachOf(person, 'tasks.edit')).toBeNull();
  });

  it('a switch that is on at some reach counts as on for "may they do this anywhere"', () => {
    expect(can(me(['tasks.delete'], { 'tasks.delete': 'own' }), 'tasks.delete')).toBe(true);
  });
});

describe('canOnPerson', () => {
  const teams = [
    { members: [{ userId: 'ana' }, { userId: 'bia' }] },
    { members: [{ userId: 'caio' }] },
  ];

  it('at "sua equipe", only on people sharing a team with them, and on themselves', () => {
    const person = me(['people.edit'], { 'people.edit': 'team' });
    expect(canOnPerson(person, 'people.edit', 'bia', teams)).toBe(true);
    expect(canOnPerson(person, 'people.edit', 'caio', teams)).toBe(false);
    expect(canOnPerson(person, 'people.edit', 'ana', [])).toBe(true);
  });

  it('at "todas", on anyone; switched off, on nobody', () => {
    const everyone = me(['people.edit'], { 'people.edit': 'all' });
    expect(canOnPerson(everyone, 'people.edit', 'caio', teams)).toBe(true);
    expect(canOnPerson(me([]), 'people.edit', 'bia', teams)).toBe(false);
  });
});

describe('canAny', () => {
  it('is true when one of the switches is on, false when none is', () => {
    expect(canAny(me(['lists.tags']), ['lists.teams', 'lists.tags'])).toBe(true);
    expect(canAny(me(['lists.tags']), ['lists.teams'])).toBe(false);
  });
});

describe('canOnBoard', () => {
  const board = (allowed?: BoardDetailResponse['allowedBoardActions']) =>
    ({ allowedBoardActions: allowed }) as unknown as BoardDetailResponse;

  it('follows the board’s own list of what the person may do there', () => {
    expect(canOnBoard(board(['boards.edit_stages']), 'boards.edit_stages')).toBe(true);
    expect(canOnBoard(board(['boards.edit_stages']), 'boards.manage_rules')).toBe(false);
  });

  it('is false for a board without the list', () => {
    expect(canOnBoard(board(undefined), 'boards.edit_stages')).toBe(false);
  });
});
