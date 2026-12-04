// The view of Todos os clientes in the address (`/clientes?filter=inactive&page=2`, listView.ts),
// by default every client, the most active first.
import {
  clientListFilters,
  clientSortKeys,
  type ClientListFilter,
  type ClientSortKey,
} from '@rr/shared';
import { searchOfView, viewFromSearch, type ListViewSpec } from '../lists/listView.js';
import type { SortDirection } from '../lists/SortableHeader.js';

export type ClientListView = {
  filter: ClientListFilter;
  search: string;
  sort: ClientSortKey;
  direction: SortDirection;
  page: number;
};

const CLIENT_LIST_VIEW: ListViewSpec<ClientListView> = {
  defaults: { filter: 'all', search: '', sort: 'activity', direction: 'desc', page: 1 },
  choices: { filter: clientListFilters, sort: clientSortKeys, direction: ['asc', 'desc'] },
};

export function clientViewFrom(search: Record<string, unknown>): ClientListView {
  return viewFromSearch(CLIENT_LIST_VIEW, search);
}

export function clientViewSearch(view: ClientListView): Partial<ClientListView> {
  return searchOfView(CLIENT_LIST_VIEW, view);
}
