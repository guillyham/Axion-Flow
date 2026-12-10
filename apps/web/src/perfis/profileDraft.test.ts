import type { PermissionKey } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { PERMISSION_GROUPS, permissionKeys } from './catalogue.js';
import { changedKeys, grantsWith, isGranted, setSwitches } from './profileDraft.js';
import type { PermissionProfile } from './profiles.js';

const member: PermissionProfile = {
  id: 'membro',
  name: 'Membro',
  description: 'Trabalha nas tarefas e cuida do próprio tempo.',
  builtInRole: 'member',
  isLocked: false,
  grants: ['tasks.create', 'time.adjust_own', 'time.justify_days'],
  reaches: {},
  people: [],
  createdAt: '2026-11-28T00:00:00.000Z',
  updatedAt: '2026-11-28T00:00:00.000Z',
};

describe('the catalogue', () => {
  it('has the six groups of spec §23 and its switches, plus "own tasks"', () => {
    expect(PERMISSION_GROUPS.map((group) => group.key)).toEqual([
      'quadros',
      'tarefas',
      'tempo',
      'pessoas',
      'cadastros',
      'integracoes',
    ]);
    expect(permissionKeys()).toHaveLength(33);
    expect(new Set(permissionKeys()).size).toBe(33);
  });
});

describe('a profile being edited', () => {
  it('reads the saved grants until a switch is changed', () => {
    expect(isGranted(member, {}, 'time.adjust_own')).toBe(true);
    expect(isGranted(member, {}, 'time.adjust_others')).toBe(false);
    expect(isGranted(member, { 'time.adjust_others': true }, 'time.adjust_others')).toBe(true);
  });

  it('Administrador has every switch on, whatever the draft says', () => {
    const admin: PermissionProfile = {
      ...member,
      builtInRole: 'admin',
      isLocked: true,
      grants: [],
    };
    expect(isGranted(admin, { 'time.adjust_others': false }, 'time.adjust_others')).toBe(true);
  });

  it('a fixed read-only profile has no write switches', () => {
    const readOnly: PermissionProfile = {
      ...member,
      builtInRole: null,
      isLocked: true,
      grants: [],
    };
    expect(isGranted(readOnly, {}, 'tasks.create')).toBe(false);
  });

  it('a switch put back the way it was saved is no longer a change', () => {
    const changed = setSwitches(member, {}, ['time.adjust_others'], true);
    expect(changedKeys(changed)).toEqual(['time.adjust_others']);
    expect(changedKeys(setSwitches(member, changed, ['time.adjust_others'], false))).toEqual([]);
  });

  it('"Ligar todas" turns on the whole group, counting only the ones that change', () => {
    const time: PermissionKey[] = [
      'time.adjust_own',
      'time.adjust_others',
      'time.justify_days',
      'time.see_others',
    ];
    const draft = setSwitches(member, {}, time, true);
    expect(changedKeys(draft)).toEqual(['time.adjust_others', 'time.see_others']);
  });

  it('saving writes the saved grants with the draft applied, in catalogue order', () => {
    const draft = { 'time.adjust_own': false, 'boards.edit_stages': true };
    expect(grantsWith(member, draft)).toEqual([
      'boards.edit_stages',
      'tasks.create',
      'time.justify_days',
    ]);
  });
});
