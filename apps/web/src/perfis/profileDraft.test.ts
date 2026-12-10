import { permissionKeyList, REACHES, type PermissionHolder, type PermissionKey } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { PERMISSION_GROUPS, permissionKeys } from './catalogue.js';
import {
  changedKeys,
  grantsWith,
  setReach,
  setSwitches,
  switchOf,
  type ProfileDraft,
} from './profileDraft.js';
import { mayGiveReach, mayTurnOn } from './editorCeiling.js';
import type { PermissionProfile } from './profiles.js';

const member: PermissionProfile = {
  id: 'membro',
  name: 'Membro',
  description: 'Trabalha nas tarefas e cuida do próprio tempo.',
  builtInRole: 'member',
  isLocked: false,
  grants: ['tasks.create', 'tasks.edit', 'time.adjust_own', 'time.justify_days'],
  reaches: { 'tasks.edit': 'all' },
  people: [],
  createdAt: '2026-11-28T00:00:00.000Z',
  updatedAt: '2026-11-28T00:00:00.000Z',
};

const administrator: PermissionHolder = { isAdministrator: true, permissions: [], reaches: {} };

const isOn = (draft: ProfileDraft, key: PermissionKey, profile = member) =>
  switchOf(profile, draft, key).isOn;
const reachIn = (draft: ProfileDraft, key: PermissionKey) => switchOf(member, draft, key).reach;
const turn = (draft: ProfileDraft, keys: PermissionKey[], on: boolean, editor = administrator) =>
  setSwitches(member, draft, keys, on, editor);

describe('the catalogue', () => {
  it('has the six groups of the menu, in its order', () => {
    expect(PERMISSION_GROUPS.map((group) => group.key)).toEqual([
      'quadros',
      'tarefas',
      'tempo',
      'pessoas',
      'cadastros',
      'integracoes',
    ]);
    const tempo = PERMISSION_GROUPS.find((group) => group.key === 'tempo')!;
    expect(tempo.permissions).toEqual(['time.adjust_own', 'time.see_others', 'time.justify_days']);
  });

  it('lists every switch once, but the company rules, which do nothing', () => {
    expect([...permissionKeys()].sort()).toEqual(
      permissionKeyList.filter((key) => key !== 'automations.company_rules').sort(),
    );
  });
});

describe('a profile being edited', () => {
  it('reads the saved switches and reaches until one is changed', () => {
    expect(switchOf(member, {}, 'tasks.edit')).toEqual({ isOn: true, reach: 'all' });
    expect(isOn({}, 'time.see_others')).toBe(false);
    expect(isOn(turn({}, ['time.see_others'], true), 'time.see_others')).toBe(true);
  });

  it('Administrador has every switch on at its widest, whatever the draft says', () => {
    const admin: PermissionProfile = {
      ...member,
      builtInRole: 'admin',
      isLocked: true,
      grants: [],
      reaches: {},
    };
    const draft = { 'tasks.delete': { isOn: false, reach: 'own' } } as const;
    expect(switchOf(admin, draft, 'tasks.delete')).toEqual({ isOn: true, reach: 'all' });
  });

  it('a fixed read-only profile has no write switches', () => {
    const readOnly: PermissionProfile = {
      ...member,
      builtInRole: null,
      isLocked: true,
      grants: [],
    };
    expect(isOn({}, 'tasks.create', readOnly)).toBe(false);
  });

  it('a switch put back the way it was saved is no longer a change', () => {
    const changed = turn({}, ['time.see_others'], true);
    expect(changedKeys(member, changed)).toEqual(['time.see_others']);
    expect(changedKeys(member, turn(changed, ['time.see_others'], false))).toEqual([]);
  });

  it('another reach is a change, and the saved one again is not', () => {
    const narrowed = setReach(member, {}, 'tasks.edit', 'own');
    expect(changedKeys(member, narrowed)).toEqual(['tasks.edit']);
    expect(changedKeys(member, setReach(member, narrowed, 'tasks.edit', 'all'))).toEqual([]);
  });

  it('keeps the reach chosen when the switch goes off and on again', () => {
    const narrowed = setReach(member, {}, 'tasks.edit', 'team');
    const off = turn(narrowed, ['tasks.edit'], false);
    expect(isOn(off, 'tasks.edit')).toBe(false);
    expect(reachIn(turn(off, ['tasks.edit'], true), 'tasks.edit')).toBe('team');
  });

  it('keeps it too on a switch that was saved off', () => {
    const on = setReach(member, turn({}, ['tasks.delete'], true), 'tasks.delete', 'own');
    const off = turn(on, ['tasks.delete'], false);
    expect(changedKeys(member, off)).toEqual([]);
    expect(reachIn(turn(off, ['tasks.delete'], true), 'tasks.delete')).toBe('own');
  });

  it('a switch first turned on reaches as the menu proposes: boards one administers, else everyone', () => {
    const draft = turn({}, ['boards.archive', 'people.edit', 'boards.create'], true);
    expect(reachIn(draft, 'boards.archive')).toBe('administered');
    expect(reachIn(draft, 'people.edit')).toBe('all');
    expect(reachIn(draft, 'boards.create')).toBeNull();
  });

  it('"Ligar todas" turns on the whole group, counting only the ones that change', () => {
    const time: PermissionKey[] = ['time.adjust_own', 'time.see_others', 'time.justify_days'];
    expect(changedKeys(member, turn({}, time, true))).toEqual(['time.see_others']);
  });

  it('saving writes the saved grants with the draft applied, each with its reach, in catalogue order', () => {
    let draft = turn({}, ['time.adjust_own'], false);
    draft = turn(draft, ['boards.edit_stages'], true);
    draft = setReach(member, draft, 'tasks.edit', 'own');
    expect(grantsWith(member, draft)).toEqual([
      { key: 'boards.edit_stages', reach: 'administered' },
      { key: 'tasks.create', reach: null },
      { key: 'tasks.edit', reach: 'own' },
      { key: 'time.justify_days', reach: null },
    ]);
  });
});

// The server refuses a switch, or a reach, beyond the editor's own (`assertMayGrant`).
describe('an editor who is not an administrator', () => {
  const editor: PermissionHolder = {
    isAdministrator: false,
    permissions: ['people.manage_profiles', 'tasks.edit', 'tasks.delete'],
    reaches: { 'tasks.edit': 'own', 'tasks.delete': 'team' },
  };

  it('may turn on only the switches they have, and turn back on one that was saved on', () => {
    expect(mayTurnOn(editor, member, 'tasks.delete')).toBe(true);
    expect(mayTurnOn(editor, member, 'tasks.reopen')).toBe(false);
    expect(mayTurnOn(editor, member, 'time.adjust_own')).toBe(true);
    for (const key of permissionKeyList) expect(mayTurnOn(administrator, member, key)).toBe(true);
  });

  it('may give a reach up to their own, or the one that is saved', () => {
    const given = (key: PermissionKey) =>
      (REACHES[key] ?? []).filter((reach) => mayGiveReach(editor, member, key, reach));
    expect(given('tasks.delete')).toEqual(['own', 'team']);
    expect(given('tasks.edit')).toEqual(['own', 'all']);
    expect(given('people.edit')).toEqual([]);
  });

  it('a switch they turn on starts within their own reach', () => {
    expect(reachIn(turn({}, ['tasks.delete'], true, editor), 'tasks.delete')).toBe('team');
  });

  it('"Ligar todas" leaves off what they may not give', () => {
    const draft = turn({}, ['tasks.delete', 'tasks.reopen'], true, editor);
    expect(changedKeys(member, draft)).toEqual(['tasks.delete']);
  });
});
