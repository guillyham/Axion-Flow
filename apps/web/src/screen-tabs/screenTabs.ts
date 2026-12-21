// Screen tabs ("Abrir telas em abas", owner idea 2026-12-21; design
// docs/superpowers/specs/2026-12-21-screen-tabs-design.md): with the preference on, every page the
// person opens other than a board or a task gets its own tab on the strip, between the board tab
// and the task tabs, so moving between Equipes, a person, a project and the board is one click.
// This module says which pages are screens, and how the stored list of their paths changes when a
// tab opens or closes. The board keeps its one tab, and a task its task tab; the forms that create
// or edit a custom report are left and finished, so they are no tab either.
import { MAX_SCREEN_TABS, type PermissionKey } from '@rr/shared';
import { empresaSectionsFor } from '../pending/top-bar.js';

export type ScreenTabKind =
  | 'boardList'
  | 'teams'
  | 'person'
  | 'me'
  | 'projects'
  | 'project'
  | 'tasks'
  | 'clients'
  | 'client'
  | 'reports'
  | 'timesheet'
  | 'projectHours'
  | 'customReport'
  | 'apiWiki';

/** One screen tab: what kind of page it is, its path, and the id of the thing it shows, if any. */
export type ScreenTab = { kind: ScreenTabKind; path: string; id: string | null };

/** The screens, by their path; `([^/]+)` is the id of a page of one thing. */
const SCREEN_PAGES: readonly { pattern: RegExp; kind: ScreenTabKind }[] = [
  { pattern: /^\/boards$/, kind: 'boardList' },
  { pattern: /^\/equipes$/, kind: 'teams' },
  { pattern: /^\/pessoas\/([^/]+)$/, kind: 'person' },
  { pattern: /^\/eu$/, kind: 'me' },
  { pattern: /^\/projetos$/, kind: 'projects' },
  { pattern: /^\/projetos\/([^/]+)$/, kind: 'project' },
  { pattern: /^\/tarefas$/, kind: 'tasks' },
  { pattern: /^\/clientes$/, kind: 'clients' },
  { pattern: /^\/clientes\/([^/]+)$/, kind: 'client' },
  { pattern: /^\/relatorios$/, kind: 'reports' },
  { pattern: /^\/relatorios\/planilhas$/, kind: 'timesheet' },
  { pattern: /^\/relatorios\/horas-por-projeto$/, kind: 'projectHours' },
  { pattern: /^\/relatorios\/personalizados\/(?!novo$)([^/]+)$/, kind: 'customReport' },
  { pattern: /^\/empresa\/api$/, kind: 'apiWiki' },
];

/** The screen tab of the page at `pathname`, or null when that page is no screen. */
export function screenTabOf(pathname: string): ScreenTab | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  for (const { pattern, kind } of SCREEN_PAGES) {
    const match = pattern.exec(path);
    if (!match) continue;
    const id = match[1] === undefined ? null : decodeURIComponent(match[1]);
    return { kind, path, id };
  }
  return null;
}

/** The kinds of tab that show Relatórios and its reports. */
const REPORT_KINDS: ReadonlySet<ScreenTabKind> = new Set([
  'reports',
  'timesheet',
  'projectHours',
  'customReport',
]);

/**
 * Whether the person may see `tab`: a report screen only while Empresa offers them Relatórios
 * (pending/top-bar.ts). A tab they may not see is hidden, not closed: it shows again if the
 * permission comes back.
 */
export function screenTabAllowed(
  tab: ScreenTab,
  may: (permission: PermissionKey) => boolean,
): boolean {
  if (!REPORT_KINDS.has(tab.kind)) return true;
  return empresaSectionsFor(may).includes('reports');
}

const gone = new Set<string>();
const goneListeners = new Set<() => void>();
let goneVersion = 0;

/**
 * The paths of tabs whose page answered that it is not there (404: deleted, or no longer visible
 * to the person) during this visit. Their tab hides at once, and is no neighbour to go to; they
 * are left out of the stored list the next time it is saved for another reason, so hiding writes
 * nothing of its own. Read by the strip through `subscribeToGoneScreenTabs`.
 */
export const goneScreenTabs: ReadonlySet<string> = gone;

/** Notes that the page at `path` answered 404. */
export function markScreenTabGone(path: string): void {
  if (gone.has(path)) return;
  gone.add(path);
  goneVersion += 1;
  for (const listener of goneListeners) listener();
}

/** For `useSyncExternalStore`: calls `listener` when a tab is found gone; returns the unsubscribe. */
export function subscribeToGoneScreenTabs(listener: () => void): () => void {
  goneListeners.add(listener);
  return () => goneListeners.delete(listener);
}

/** For `useSyncExternalStore`: changes each time a tab is found gone. */
export function goneScreenTabsVersion(): number {
  return goneVersion;
}

/**
 * `path` added at the end when not open yet. At `MAX_SCREEN_TABS` the leftmost tab that is not
 * `current` makes room. Tabs in `gone` are left out.
 */
export function openScreenTab(
  tabs: readonly string[],
  path: string,
  current: string | null,
  gone: ReadonlySet<string>,
): string[] {
  const kept = tabs.filter((tab) => !gone.has(tab));
  if (kept.includes(path)) return kept;
  if (kept.length >= MAX_SCREEN_TABS) {
    const leftmostNotShown = kept.findIndex((tab) => tab !== current);
    kept.splice(leftmostNotShown, 1);
  }
  return [...kept, path];
}

/** The tabs without `path`, and without those in `gone`. */
export function closeScreenTab(
  tabs: readonly string[],
  path: string,
  gone: ReadonlySet<string>,
): string[] {
  return tabs.filter((tab) => tab !== path && !gone.has(tab));
}

/** The tab to show after closing `closing`: its right neighbour, else its left, else null. */
export function nextScreenTabAfterClose(tabs: readonly string[], closing: string): string | null {
  const index = tabs.indexOf(closing);
  if (index === -1) return null;
  return tabs[index + 1] ?? tabs[index - 1] ?? null;
}
