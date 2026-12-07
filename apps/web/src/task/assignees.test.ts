import type { UserResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { assignablePeople, withAssignee, withoutAssignee } from './assignees.js';

function person(id: string, name: string, isActive = true): UserResponse {
  return {
    id,
    name,
    username: id,
    email: `${id}@example.com`,
    role: 'member',
    profileId: 'membro',
    isActive,
    isSetupAccount: false,
    locale: 'pt-BR',
    timeZone: null,
    photoUrl: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };
}

describe('withAssignee', () => {
  it('adds a new person after the ones already assigned', () => {
    expect(withAssignee(['ana', 'bia'], 'caio')).toEqual(['ana', 'bia', 'caio']);
  });

  it('keeps the list as it is for someone already assigned', () => {
    const ids = ['ana', 'bia'];
    expect(withAssignee(ids, 'ana')).toBe(ids);
  });
});

describe('withoutAssignee', () => {
  it('takes the person out and keeps the others in order', () => {
    expect(withoutAssignee(['ana', 'bia', 'caio'], 'bia')).toEqual(['ana', 'caio']);
  });
});

describe('assignablePeople', () => {
  const users = [person('ana', 'Ana'), person('bia', 'Bia'), person('caio', 'Caio', false)];

  it('offers the active people on the board, in the order the list came', () => {
    const offered = assignablePeople(users, ['bia', 'ana', 'caio'], []);
    expect(offered.map((p) => p.id)).toEqual(['ana', 'bia']);
  });

  it('keeps someone already assigned in the list even when no longer on the board', () => {
    const offered = assignablePeople(users, ['ana'], ['bia']);
    expect(offered.map((p) => p.id)).toEqual(['ana', 'bia']);
  });
});
