// Which tabs of Configurações a person gets, by the switches of their profile (spec §23), and
// E-mail (the SMTP gateway), Importar (from another system), Erros (the error registry) and Log
// de atividades for administrators only (the Administrador profile, never the role alone), as the
// server decides (`canManageEmailSettings`, `isAdministrator`, `canSeeErrorRegistry`,
// `canSeeActivityLog`). The
// server decides each change (`assertCan` in apps/api/src/commands/permissions.ts); this mirrors
// it only to show the tabs and the menu item, so nobody is offered a screen whose every change
// would be refused.
import type { PermissionKey } from '@rr/shared';
import type { Me } from '../api.js';
import { canAny } from '../permissions/can.js';

export const SETTINGS_TABS = [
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
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/**
 * Tabs no switch gives, only the Administrador profile: they hold secrets or show the system
 * inside.
 */
type AdminOnlyTab = 'email' | 'imports' | 'errors' | 'activity';

const ADMIN_ONLY_TABS: readonly SettingsTab[] = ['email', 'imports', 'errors', 'activity'];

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
  // Pessoas: whoever invites, edits, deactivates people or binds their profiles.
  users: ['people.invite', 'people.edit', 'people.deactivate', 'people.bind_profiles'],
  holidays: ['people.edit'],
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

/** Whether the account menu offers Configurações at all. */
export function canManageCompanySettings(me: Me): boolean {
  return settingsTabsFor(me).length > 0;
}
