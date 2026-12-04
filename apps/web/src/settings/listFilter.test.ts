import { describe, expect, it } from 'vitest';
import { filterRows, matchesSearch, pickable } from './listFilter.js';

type Item = { id: string; name: string; isArchived: boolean };

const items: Item[] = [
  { id: '1', name: 'Revisão', isArchived: false },
  { id: '2', name: 'Implementação Web', isArchived: false },
  { id: '3', name: 'Legado', isArchived: true },
];
const isArchived = (item: Item) => item.isArchived;
const searchText = (item: Item) => [item.name];

describe('matchesSearch', () => {
  it('ignores accents and capitals', () => {
    expect(matchesSearch(['Revisão'], 'REVISAO')).toBe(true);
    expect(matchesSearch(['Implementação Web'], 'web')).toBe(true);
  });

  it('matches any of the texts, and everything for an empty query', () => {
    expect(matchesSearch(['Site', 'Cliente X'], 'cliente')).toBe(true);
    expect(matchesSearch(['Site', null], '   ')).toBe(true);
    expect(matchesSearch(['Site'], 'loja')).toBe(false);
  });
});

describe('filterRows', () => {
  it('leaves archived rows out unless asked for them', () => {
    const shown = filterRows(items, { query: '', showArchived: false, isArchived, searchText });
    expect(shown.map((item) => item.id)).toEqual(['1', '2']);
    const all = filterRows(items, { query: '', showArchived: true, isArchived, searchText });
    expect(all.map((item) => item.id)).toEqual(['1', '2', '3']);
  });

  it('keeps only the rows that match the search', () => {
    const shown = filterRows(items, { query: 'revi', showArchived: true, isArchived, searchText });
    expect(shown.map((item) => item.id)).toEqual(['1']);
  });
});

describe('pickable', () => {
  it('leaves archived items out of a picker', () => {
    expect(pickable(items, isArchived, null).map((item) => item.id)).toEqual(['1', '2']);
  });

  it('keeps the archived item that is already chosen, so the picker still shows it', () => {
    expect(pickable(items, isArchived, '3').map((item) => item.id)).toEqual(['1', '2', '3']);
  });
});
