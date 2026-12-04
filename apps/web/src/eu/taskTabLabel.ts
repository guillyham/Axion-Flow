// Shared task-tab labels for Eu and a teammate's profile.
import type { TFunction } from 'i18next';
import type { EuListTab } from './myTasks.js';

export function taskTabLabel(t: TFunction, tab: EuListTab, personName?: string): string {
  return personName === undefined
    ? t(`eu.tab.${tab}`)
    : t(`personTasks.tab.${tab}`, { name: personName });
}
