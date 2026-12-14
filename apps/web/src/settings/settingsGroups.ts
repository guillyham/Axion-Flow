// Configurações da empresa's sections in categories (owner request 2026-12-14: one list of fifteen
// made little sense). The menu shows each category's heading above its sections; `SETTINGS_TABS`
// (permissions.ts) lists the same sections in the same order, which settingsGroups.test.ts holds.
import type { SettingsTab } from './permissions.js';

export type SettingsGroupId = 'registers' | 'people' | 'connections' | 'system';

export type SettingsGroup = { id: SettingsGroupId; tabs: readonly SettingsTab[] };

export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  // Cadastros: the lists every board shares.
  { id: 'registers', tabs: ['types', 'projects', 'clients', 'tags', 'justificationReasons'] },
  // Pessoas: who works, with which access, and on which days.
  { id: 'people', tabs: ['teams', 'users', 'profiles', 'holidays'] },
  // Conexões: what talks to other systems.
  { id: 'connections', tabs: ['integrations', 'email', 'imports'] },
  // Sistema: keeping the installation safe and watched.
  { id: 'system', tabs: ['backups', 'errors', 'activity'] },
];

/** The categories holding any of `tabs` (the person's), each with only those; empty ones left out. */
export function settingsGroupsFor(tabs: readonly SettingsTab[]): SettingsGroup[] {
  const given = new Set(tabs);
  return SETTINGS_GROUPS.map((group) => ({
    id: group.id,
    tabs: group.tabs.filter((tab) => given.has(tab)),
  })).filter((group) => group.tabs.length > 0);
}
