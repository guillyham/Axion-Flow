// @vitest-environment happy-dom
// Eu remembers its last view per person in this browser, so leaving Eu and coming back keeps it.
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_EU_VIEW, type EuView } from './euView.js';
import { euEntrySearch, rememberEuView } from './euViewMemory.js';

const ANA = 'ana-id';
const BRUNO = 'bruno-id';

const anasView: EuView = {
  ...DEFAULT_EU_VIEW,
  tab: 'created',
  situation: 'all',
  search: 'contrato',
  sort: 'due',
  direction: 'asc',
  fields: '{"dates":{"due":"overdue"}}',
};

afterEach(() => {
  localStorage.clear();
});

describe("Eu's remembered view (owner, 2026-12-10)", () => {
  it('brings back the last view when Eu is entered with none in the address', () => {
    rememberEuView(ANA, anasView);

    expect(euEntrySearch(ANA, {})).toEqual({
      tab: 'created',
      situation: 'all',
      search: 'contrato',
      sort: 'due',
      direction: 'asc',
      fields: '{"dates":{"due":"overdue"}}',
    });
  });

  it('keeps a task window the address asks for beside the remembered view', () => {
    rememberEuView(ANA, anasView);

    expect(euEntrySearch(ANA, { task: 7 })).toMatchObject({ tab: 'created', task: 7 });
  });

  it('leaves an address that names a view as it is', () => {
    rememberEuView(ANA, anasView);

    expect(euEntrySearch(ANA, { tab: 'follow' })).toBeNull();
    expect(euEntrySearch(ANA, { sort: 'news' })).toBeNull();
  });

  it('is kept per person: another person in the same browser starts from the defaults', () => {
    rememberEuView(ANA, anasView);

    expect(euEntrySearch(BRUNO, {})).toBeNull();
  });

  it('forgets the view once the person goes back to the defaults', () => {
    rememberEuView(ANA, anasView);
    rememberEuView(ANA, DEFAULT_EU_VIEW);

    expect(euEntrySearch(ANA, {})).toBeNull();
  });

  it('ignores a stored value it cannot read, and values Eu does not offer', () => {
    localStorage.setItem(`rr:eu-view:${ANA}`, 'not json');
    expect(euEntrySearch(ANA, {})).toBeNull();

    localStorage.setItem(`rr:eu-view:${ANA}`, JSON.stringify({ sort: 'sideways', tab: 'follow' }));
    expect(euEntrySearch(ANA, {})).toEqual({ tab: 'follow' });
  });
});
