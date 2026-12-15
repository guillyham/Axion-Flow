// A project page's tabs and the `?tab=` part of its address. On their own, apart from the page,
// so the router can read the address without loading the page itself (it loads on first visit).

export const PROJECT_TABS = ['settings', 'description', 'statistics', 'tasks', 'files'] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

/**
 * The tabs this person gets. Configurações only with the switch that lets them change projects;
 * the server checks the same switch on every change it makes.
 */
export function projectTabsFor(mayManage: boolean): readonly ProjectTab[] {
  return mayManage ? PROJECT_TABS : PROJECT_TABS.filter((part) => part !== 'settings');
}

/** The tab an address asks for; Estatísticas when it names none (or one that does not exist). */
export function projectPageSearch(search: Record<string, unknown>): { tab?: ProjectTab } {
  const tab = PROJECT_TABS.find((candidate) => candidate === search.tab);
  return tab === undefined || tab === 'statistics' ? {} : { tab };
}
