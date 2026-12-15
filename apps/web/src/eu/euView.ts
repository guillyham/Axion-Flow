// The view of the Eu screen in the address (`/eu?tab=created&sort=due&direction=desc`): the sub-tab,
// and for the task lists the situation, search, order, its direction and the sidebar's filters.
// Opening a task records the address it left, so closing the task comes back to Eu as it was
// (task/taskOrigins.ts, owner request 2026-12-09); a reload keeps it too. Only what differs from
// the defaults is written (lists/listView.ts); `task` is the window open over the screen.
import { searchOfView, viewFromSearch, type ListViewSpec } from '../lists/listView.js';
import type { SortDirection } from '../lists/SortableHeader.js';
import { taskWindowSearch, type TaskWindowSearch } from '../task/taskAddress.js';
import type { EuTab } from './EuTabs.js';
import type { Situation, SortOrder } from './myTasks.js';

export type EuView = {
  tab: EuTab;
  situation: Situation;
  search: string;
  /** '': the sub-tab's own order (myTasks.ts DEFAULT_SORT). */
  sort: SortOrder | '';
  /** '': the order's usual way (myTasks.ts usualSortDirection). */
  direction: SortDirection | '';
  /** The sidebar's filters as JSON (board/filters.ts), '' for none. */
  fields: string;
};

export type EuSearch = Partial<EuView> & TaskWindowSearch;

export const DEFAULT_EU_VIEW: EuView = {
  tab: 'mine',
  situation: 'open',
  search: '',
  sort: '',
  direction: '',
  fields: '',
};

const EU_VIEW: ListViewSpec<EuView> = {
  defaults: DEFAULT_EU_VIEW,
  choices: {
    tab: ['mine', 'created', 'follow', 'time', 'automations'],
    situation: ['open', 'delivered', 'all'],
    sort: ['', 'priority', 'stage', 'due', 'recent', 'news'],
    direction: ['', 'asc', 'desc'],
  },
};

/** The route's search: the view's known keys and the window's task; anything else goes. */
export function euSearchFrom(search: Record<string, unknown>): EuSearch {
  // The router reads "64068" as a number; a search for a task number is still text.
  const text = typeof search.search === 'number' ? String(search.search) : search.search;
  const view = viewFromSearch(EU_VIEW, { ...search, search: text });
  return { ...searchOfView(EU_VIEW, view), ...taskWindowSearch(search) };
}

export function euViewFrom(search: EuSearch): EuView {
  return viewFromSearch(EU_VIEW, search);
}

export function euSearchOf(view: EuView, task: number | undefined): EuSearch {
  const search: EuSearch = searchOfView(EU_VIEW, view);
  if (task !== undefined) search.task = task;
  return search;
}
