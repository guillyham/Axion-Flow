import { DEFAULT_GRANTS, permissionKeyList, type PermissionKey } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import type { Me } from '../api.js';
import { canManageCompanySettings, settingsTabsFor } from './permissions.js';

function me(
  permissions: readonly PermissionKey[],
  { role = 'member', isAdministrator = false } = {},
): Me {
  return {
    id: 'ana',
    name: 'Ana',
    username: 'ana',
    email: null,
    role,
    profile: {
      id: 'perfil',
      name: 'Perfil',
      isAdministrator,
      permissions: [...permissions],
      reaches: {},
    },
    preferences: {} as Me['preferences'],
    photoUrl: null,
    setupAccountExists: false,
    isSetupAccount: false,
    mustChangePassword: false,
  };
}

describe('settingsTabsFor', () => {
  it('gives the Administrador every tab', () => {
    expect(settingsTabsFor(me(permissionKeyList))).toEqual([
      'types',
      'projects',
      'clients',
      'tags',
      'teams',
      'users',
      'holidays',
      'justificationReasons',
      'profiles',
      'integrations',
    ]);
  });

  it('gives an administrator E-mail, Importar, the error registry and the activity log too, last', () => {
    expect(
      settingsTabsFor(me(permissionKeyList, { role: 'admin', isAdministrator: true })),
    ).toEqual([
      'types',
      'projects',
      'clients',
      'tags',
      'teams',
      'users',
      'holidays',
      'justificationReasons',
      'profiles',
      'integrations',
      'email',
      'imports',
      'errors',
      'activity',
    ]);
  });

  it('never gives E-mail to anyone but an admin, since it holds the SMTP login', () => {
    expect(settingsTabsFor(me(permissionKeyList, { role: 'manager' }))).not.toContain('email');
  });

  it('never gives Importar to anyone but an admin, whatever their switches', () => {
    expect(settingsTabsFor(me(permissionKeyList, { role: 'manager' }))).not.toContain('imports');
  });

  it('never gives the error registry to anyone but an admin, whatever their switches', () => {
    expect(settingsTabsFor(me(permissionKeyList, { role: 'manager' }))).not.toContain('errors');
  });

  it('never gives the activity log to anyone but an admin, whatever their switches', () => {
    expect(settingsTabsFor(me(permissionKeyList, { role: 'manager' }))).not.toContain('activity');
  });

  it('goes by the profile, not the role: an admin role on another profile gets neither', () => {
    const tabs = settingsTabsFor(me(permissionKeyList, { role: 'admin' }));
    expect(tabs).not.toContain('email');
    expect(tabs).not.toContain('errors');
    expect(tabs).not.toContain('activity');
  });

  it.each(['people.invite', 'people.edit', 'people.deactivate'] as const)(
    'shows Usuários to someone with only %s',
    (permission) => {
      expect(settingsTabsFor(me([permission]))).toEqual(
        permission === 'people.edit' ? ['users', 'holidays'] : ['users'],
      );
    },
  );

  it.each(['integrations.api_tokens', 'integrations.webhooks'] as const)(
    'shows integrations for %s',
    (permission) => {
      expect(settingsTabsFor(me([permission]))).toEqual(['integrations']);
    },
  );

  it('shows Motivos de justificativa only to whoever keeps that list', () => {
    expect(settingsTabsFor(me(['lists.justification_reasons']))).toEqual(['justificationReasons']);
    expect(settingsTabsFor(me(['time.justify_days', 'lists.tags']))).toEqual(['tags']);
  });

  it('gives the default Gestor the lists it may change: projects, clients and teams', () => {
    expect(settingsTabsFor(me(DEFAULT_GRANTS.manager.map((grant) => grant.key)))).toEqual([
      'projects',
      'clients',
      'teams',
    ]);
  });

  it('shows Usuários and Perfis to someone who only binds people to profiles', () => {
    expect(settingsTabsFor(me(['people.bind_profiles']))).toEqual(['users', 'profiles']);
  });
});

describe('canManageCompanySettings', () => {
  it('is false for someone with none of the panel’s switches, as the default Membro', () => {
    expect(canManageCompanySettings(me(DEFAULT_GRANTS.member.map((grant) => grant.key)))).toBe(
      false,
    );
    expect(canManageCompanySettings(me(['lists.tags']))).toBe(true);
  });
});
