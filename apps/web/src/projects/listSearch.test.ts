// Todos os projetos keeps its view in the address.
import { DEFAULT_LIST_VIEW, listViewFrom, listViewSearch } from './listSearch.js';
import { nextSort } from '../lists/SortableHeader.js';

test('an empty address is every project, the most active first, page 1', () => {
  expect(listViewFrom({})).toEqual(DEFAULT_LIST_VIEW);
});

test('an address keeps the filter, search, sort and page it names', () => {
  const view = listViewFrom({
    filter: 'closed',
    search: 'build',
    sort: 'name',
    direction: 'asc',
    page: 3,
  });

  expect(view).toEqual({
    fields: '',
    filter: 'closed',
    search: 'build',
    sort: 'name',
    direction: 'asc',
    page: 3,
  });
});

test('project field filters survive a URL round trip and malformed filters are discarded', () => {
  const fields = JSON.stringify({ visibility: 'selected', numbers: { totalTasks: { min: 2 } } });
  expect(listViewFrom(listViewSearch({ ...DEFAULT_LIST_VIEW, fields })).fields).toBe(fields);
  expect(listViewFrom({ fields: '{broken' }).fields).toBe('');
});

test('anything unknown falls back to the defaults', () => {
  expect(listViewFrom({ filter: 'archived', sort: 'colour', page: -2 })).toEqual(DEFAULT_LIST_VIEW);
});

test('only what differs from the defaults is written to the address', () => {
  expect(listViewSearch({ ...DEFAULT_LIST_VIEW, filter: 'open', page: 2 })).toEqual({
    filter: 'open',
    page: 2,
  });
});

test('a heading sorts descending first, then turns the order around', () => {
  const byName = nextSort({ sort: 'activity', direction: 'desc' }, 'name');

  expect(byName).toEqual({ sort: 'name', direction: 'desc' });
  expect(nextSort(byName, 'name')).toEqual({ sort: 'name', direction: 'asc' });
});

test('a heading may sort ascending first, as names read A to Z (Configurações › Usuários)', () => {
  const byEmail = nextSort({ sort: 'person', direction: 'asc' }, 'email', 'asc');

  expect(byEmail).toEqual({ sort: 'email', direction: 'asc' });
  expect(nextSort(byEmail, 'email', 'asc')).toEqual({ sort: 'email', direction: 'desc' });
});
