import {
  DEFAULT_GRANTS,
  permissionKeyList,
  type PermissionKey,
  type TeamResponse,
} from '@rr/shared';
import { describe, expect, it } from 'vitest';
import type { Me } from '../api.js';
import {
  canManageCompanySettings,
  rightsOnNewPerson,
  rightsOnPerson,
  settingsTabsFor,
} from './permissions.js';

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
  it('gives the Administrador every tab, in the menu’s categories', () => {
    expect(settingsTabsFor(me(permissionKeyList))).toEqual([
      'types',
      'projects',
      'clients',
      'tags',
      'justificationReasons',
      'teams',
      'users',
      'profiles',
      'holidays',
      'integrations',
    ]);
  });

  it('gives an administrator E-mail, Backup, Importar, the error registry and the activity log too, last', () => {
    expect(
      settingsTabsFor(me(permissionKeyList, { role: 'admin', isAdministrator: true })),
    ).toEqual([
      'types',
      'projects',
      'clients',
      'tags',
      'justificationReasons',
      'teams',
      'users',
      'profiles',
      'holidays',
      'integrations',
      'email',
      'imports',
      'backups',
      'errors',
      'activity',
    ]);
  });

  it('never gives E-mail to anyone but an admin, since it holds the SMTP login', () => {
    expect(settingsTabsFor(me(permissionKeyList, { role: 'manager' }))).not.toContain('email');
  });

  it('never gives Backup to anyone but an admin, since a backup is the whole company', () => {
    expect(settingsTabsFor(me(permissionKeyList, { role: 'manager' }))).not.toContain('backups');
    expect(settingsTabsFor(me(permissionKeyList, { role: 'admin' }))).not.toContain('backups');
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
      expect(settingsTabsFor(me([permission]))).toEqual(['users']);
    },
  );

  // The company's holidays ask this switch; a person's schedule and days off take it too.
  it('shows Usuários and Feriados to whoever keeps Horários e calendário', () => {
    expect(settingsTabsFor(me(['lists.schedules_and_calendar']))).toEqual(['users', 'holidays']);
  });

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

describe('what may be changed about one person', () => {
  const teams = [
    { id: 't1', members: [{ userId: 'ana' }, { userId: 'bia' }] },
  ] as unknown as TeamResponse[];
  const atTeam = (...permissions: PermissionKey[]): Me => {
    const ana = me(permissions);
    const reaches = Object.fromEntries(
      permissions.filter((key) => key.startsWith('people.')).map((key) => [key, 'team']),
    );
    return { ...ana, profile: { ...ana.profile, reaches } };
  };

  it('at "sua equipe", Editar and Desativar pessoas are about those who share a team', () => {
    const ana = atTeam('people.edit', 'people.deactivate');
    const everything = {
      mayEdit: true,
      mayEditCalendar: true,
      mayBind: false,
      mayDeactivate: true,
    };
    expect(rightsOnPerson(ana, 'bia', teams)).toEqual(everything);
    expect(Object.values(rightsOnPerson(ana, 'caio', teams))).not.toContain(true);
  });

  it('Vincular perfis is about other people: only an administrator changes their own profile', () => {
    const binder = me(['people.bind_profiles']);
    const administrator = me([], { role: 'admin', isAdministrator: true });
    expect(rightsOnPerson(binder, 'bia', teams).mayBind).toBe(true);
    expect(rightsOnPerson(binder, 'ana', teams).mayBind).toBe(false);
    expect(rightsOnPerson(administrator, 'ana', teams).mayBind).toBe(true);
  });

  it('Horários e calendário alone opens only the hours and days off, of anyone', () => {
    const rights = rightsOnPerson(me(['lists.schedules_and_calendar']), 'caio', teams);
    expect(rights).toMatchObject({ mayEdit: false, mayEditCalendar: true, mayDeactivate: false });
  });

  it('someone being added is in no team yet, so only "todas" reaches them', () => {
    expect(rightsOnNewPerson(atTeam('people.edit')).mayEdit).toBe(false);
    expect(rightsOnNewPerson(me(['people.edit'])).mayEdit).toBe(true);
  });
});
