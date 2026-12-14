// Which tabs of Configurações a person gets, by the switches of their profile (spec §23), and
// E-mail (the SMTP gateway), Backup (the whole company's data), Importar (from another system),
// Erros (the error registry) and Log de atividades for administrators only (the Administrador
// profile, never the role alone), as the server decides (`canManageEmailSettings`,
// `canManageBackups`, `isAdministrator`, `canSeeErrorRegistry`, `canSeeActivityLog`). The
// server decides each change (`assertCan` in apps/api/src/commands/permissions.ts); this mirrors
// it only to show the tabs and the menu item, so nobody is offered a screen whose every change
// would be refused.
import type { PermissionKey, TeamResponse } from '@rr/shared';
import type { Me } from '../api.js';
import { can, canAny, canOnPerson, reachOf } from '../permissions/can.js';

/** In the menu's order, category by category (settingsGroups.ts). */
export const SETTINGS_TABS = [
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
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/**
 * Tabs no switch gives, only the Administrador profile: they hold secrets or show the system
 * inside.
 */
type AdminOnlyTab = 'email' | 'backups' | 'imports' | 'errors' | 'activity';

const ADMIN_ONLY_TABS: readonly SettingsTab[] = [
  'email',
  'backups',
  'imports',
  'errors',
  'activity',
];

function isAdminOnly(tab: SettingsTab): tab is AdminOnlyTab {
  return ADMIN_ONLY_TABS.includes(tab);
}

/** A tab shows for anyone with one of its switches. */
const TAB_PERMISSIONS: Record<Exclude<SettingsTab, AdminOnlyTab>, readonly PermissionKey[]> = {
  types: ['lists.task_types'],
  projects: ['lists.clients_and_projects'],
  clients: ['lists.clients_and_projects'],
  tags: ['lists.tags'],
  teams: ['lists.teams'],
  // Pessoas: whoever invites, edits, deactivates people, binds their profiles or sets their hours
  // and days off.
  users: [
    'people.invite',
    'people.edit',
    'people.deactivate',
    'people.bind_profiles',
    'lists.schedules_and_calendar',
  ],
  holidays: ['lists.schedules_and_calendar'],
  justificationReasons: ['lists.justification_reasons'],
  // Binding people without changing switches is a job of its own (Pessoas › Vincular perfis).
  profiles: ['people.manage_profiles', 'people.bind_profiles'],
  integrations: ['integrations.api_tokens', 'integrations.webhooks'],
};

/** The tabs this person gets, in the panel's order. */
export function settingsTabsFor(me: Me): SettingsTab[] {
  return SETTINGS_TABS.filter((tab) => {
    if (isAdminOnly(tab)) return me.profile.isAdministrator;
    return canAny(me, TAB_PERMISSIONS[tab]);
  });
}

/** What someone may change about one person in Usuários (their editor's parts). */
export type PersonRights = {
  /** Name, username, email, teams, time zone: Editar pessoas reaching them. */
  mayEdit: boolean;
  /**
   * Jornada, Férias e folgas, personal holidays: Editar pessoas reaching them, or Horários e
   * calendário (apps/api/src/commands/calendar-access.ts).
   */
  mayEditCalendar: boolean;
  /** Their profile: Vincular perfis, and one's own only for an administrator. */
  mayBind: boolean;
  mayDeactivate: boolean;
};

export function rightsOnPerson(
  me: Me,
  personId: string,
  teams: readonly TeamResponse[],
): PersonRights {
  const mayEdit = canOnPerson(me, 'people.edit', personId, teams);
  return {
    mayEdit,
    mayEditCalendar: mayEdit || can(me, 'lists.schedules_and_calendar'),
    mayBind: can(me, 'people.bind_profiles') && (me.profile.isAdministrator || personId !== me.id),
    mayDeactivate: canOnPerson(me, 'people.deactivate', personId, teams),
  };
}

/**
 * The same about someone being added, who is in no team yet: only the widest reach gets to them.
 */
export function rightsOnNewPerson(me: Me): Pick<PersonRights, 'mayEdit' | 'mayEditCalendar'> {
  const mayEdit = reachOf(me, 'people.edit') === 'all';
  return { mayEdit, mayEditCalendar: mayEdit || can(me, 'lists.schedules_and_calendar') };
}

/** Whether the account menu offers Configurações at all. */
export function canManageCompanySettings(me: Me): boolean {
  return settingsTabsFor(me).length > 0;
}
