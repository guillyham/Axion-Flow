// The view of Todos os projetos (and of a client's page) in the address: listView.ts with the
// list's defaults (every project, the most active first).
import {
  projectListFilters,
  projectSortKeys,
  encodedProjectFilters,
  type ProjectListFilter,
  type ProjectSortKey,
} from '@rr/shared';
import { searchOfView, viewFromSearch, type ListViewSpec } from '../lists/listView.js';
import type { SortDirection } from '../lists/SortableHeader.js';

export type ProjectListView = {
  fields: string;
  filter: ProjectListFilter;
  search: string;
  sort: ProjectSortKey;
  direction: SortDirection;
  page: number;
};

export const DEFAULT_LIST_VIEW: ProjectListView = {
  fields: '',
  filter: 'all',
  search: '',
  sort: 'activity',
  direction: 'desc',
  page: 1,
};

const PROJECT_LIST_VIEW: ListViewSpec<ProjectListView> = {
  defaults: DEFAULT_LIST_VIEW,
  choices: { filter: projectListFilters, sort: projectSortKeys, direction: ['asc', 'desc'] },
};

/** The view an address asks for. */
export function listViewFrom(search: Record<string, unknown>): ProjectListView {
  const view = viewFromSearch(PROJECT_LIST_VIEW, search);
  if (!encodedProjectFilters.safeParse(view.fields).success) view.fields = '';
  return view;
}

/** The address's search part for a view: only what differs from the defaults. */
export function listViewSearch(view: ProjectListView): Partial<ProjectListView> {
  return searchOfView(PROJECT_LIST_VIEW, view);
}
