import { permissionKeyList, SETUP_ACCOUNT_PERMISSIONS } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { bindLimitOf, newPersonBindLimitOf, type ProfileBinder } from './bindCeiling.js';

type Profile = Parameters<typeof bindLimitOf>[1];

const nobody: ProfileBinder = {
  isAdministrator: false,
  isSetupAccount: false,
  permissions: [],
  reaches: {},
};
const administrator: ProfileBinder = { ...nobody, isAdministrator: true };
/** Binds people and deletes the team's tasks. */
const binder: ProfileBinder = {
  ...nobody,
  permissions: ['people.bind_profiles', 'tasks.delete'],
  reaches: { 'tasks.delete': 'team' },
};

const profile = (
  grants: Profile['grants'],
  reaches: Profile['reaches'] = {},
  builtInRole: Profile['builtInRole'] = null,
): Profile => ({ grants, reaches, builtInRole });

const administrador = profile([...permissionKeyList], {}, 'admin');

describe('the profiles one may bind someone to', () => {
  it('has no limit within one’s own switches and reaches', () => {
    expect(bindLimitOf(binder, profile([]))).toBeNull();
    expect(bindLimitOf(binder, profile(['tasks.delete'], { 'tasks.delete': 'own' }))).toBeNull();
    expect(bindLimitOf(binder, profile(['tasks.delete'], { 'tasks.delete': 'team' }))).toBeNull();
  });

  it('names the switch one does not have', () => {
    expect(bindLimitOf(binder, profile(['lists.tags']))).toEqual({
      kind: 'beyond',
      permission: 'lists.tags',
    });
  });

  it('names the switch that reaches further than one’s own', () => {
    const wider = profile(['tasks.delete'], { 'tasks.delete': 'all' });
    expect(bindLimitOf(binder, wider)).toEqual({ kind: 'beyond', permission: 'tasks.delete' });
  });

  it('keeps Administrador for administrators, even from someone with every switch', () => {
    const everySwitch = { ...nobody, permissions: permissionKeyList };
    expect(bindLimitOf(everySwitch, administrador)).toEqual({ kind: 'administrador' });
    expect(bindLimitOf(administrator, administrador)).toBeNull();
  });

  it('has no limit for the setup account, which makes the company’s first administrator', () => {
    const setupAccount: ProfileBinder = {
      ...nobody,
      isSetupAccount: true,
      permissions: SETUP_ACCOUNT_PERMISSIONS,
    };
    expect(bindLimitOf(setupAccount, administrador)).toBeNull();
    expect(bindLimitOf(setupAccount, profile(['reports.company'], {}, 'manager'))).toBeNull();
  });

  it('a new person may always be Membro or Convidado, as Convidar pessoas makes them', () => {
    const membro = profile(['tasks.create'], {}, 'member');
    const gestor = profile(['reports.company'], {}, 'manager');
    expect(bindLimitOf(binder, membro)).not.toBeNull();
    expect(newPersonBindLimitOf(binder, membro)).toBeNull();
    expect(newPersonBindLimitOf(binder, profile([], {}, 'guest'))).toBeNull();
    expect(newPersonBindLimitOf(binder, gestor)).toEqual({
      kind: 'beyond',
      permission: 'reports.company',
    });
  });
});
