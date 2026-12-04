// "Buscar em tudo", in the middle of the top bar (board.dc.html): one field that searches tasks,
// boards, projects, clients and people (`GET /api/v1/search`). Results show as the person types,
// grouped, with the typed words marked. It is an ARIA combobox with a listbox: ↑/↓ walk the
// results, Enter opens one (a task in its tab, a board on the board), Esc closes the list and then
// clears the field. Ctrl+K or `/` puts the cursor in it from anywhere. Its "Perguntar" button hands
// what was typed to the floating history assistant (assistant/), which keeps one conversation
// across pages instead of a second one inside this dropdown.
import { parseSearchQuery, type SearchResponse } from '@rr/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { useAssistant } from '../assistant/AssistantProvider.js';
import { SEARCH_EVERYTHING_INPUT_CLASS } from '../search/focusSearchEverything.js';
import { SearchResultList } from '../search/SearchResultList.js';
import {
  flatOptions,
  nextChoosable,
  searchSections,
  type SearchOption,
} from '../search/searchOptions.js';
import { useSearchShortcut } from '../search/useSearchShortcut.js';
import { Search } from './icons.js';
import { useDismiss } from './useDismiss.js';
import { useScreenPlacement } from './useScreenPlacement.js';

/** How long typing must pause before the search runs: one request per word, not per key. */
const TYPING_PAUSE_MS = 200;

function useDebounced(value: string, delayMs: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

export function SearchEverything() {
  const { t } = useTranslation();
  const router = useRouter();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLLabelElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  // Centred under the field and inside the window: wider than the field, it ran off the right
  // edge once a narrow window put the field at the left of the top bar's second row.
  const panel = useScreenPlacement(open, field, { alignment: 'center' });
  const assistant = useAssistant();
  const askAssistant = () => {
    assistant.openWithQuestion(trimmed);
    setQuery('');
    setOpen(false);
  };
  // The highlighted option, remembered with the answer it belongs to: a new answer starts on its
  // first option that can be opened, so typing a number and pressing Enter opens that task.
  const [highlight, setHighlight] = useState<{ answer: SearchResponse | undefined; index: number }>(
    { answer: undefined, index: -1 },
  );
  useSearchShortcut(input);

  const trimmed = query.trim();
  const searched = useDebounced(trimmed, TYPING_PAUSE_MS);
  const results = useQuery({
    queryKey: ['search', searched],
    queryFn: () => api.search(searched),
    enabled: searched !== '',
    // While the next answer loads, the last one stays on screen instead of the list flickering.
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const sections = results.data ? searchSections(results.data) : [];
  const options = flatOptions(sections);
  // "Nada encontrado" only once the answer for what is in the field now has come back empty.
  const answered = results.isSuccess && !results.isPlaceholderData && searched === trimmed;
  const showList = open && trimmed !== '' && (options.length > 0 || answered);
  const words = parseSearchQuery(searched).words;
  const activeIndex =
    highlight.answer === results.data ? highlight.index : nextChoosable(options, -1, 1);

  const close = useCallback(() => setOpen(false), []);
  const root = useDismiss(open, close);

  const choose = (option: SearchOption) => {
    if (option.href === null) return;
    setOpen(false);
    setQuery('');
    input.current?.blur();
    router.history.push(option.href);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      // The first Esc closes the list, the next one clears the field (not the browser's own
      // clearing of a search field, which would do both at once).
      event.preventDefault();
      if (!open) setQuery('');
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setHighlight({ answer: results.data, index: nextChoosable(options, activeIndex, step) });
      return;
    }
    // Enter waits for the answer to what is in the field now: never a result of what was typed
    // before, still on screen while the new one loads.
    const active = options[activeIndex];
    if (event.key === 'Enter' && showList && answered && active) {
      event.preventDefault();
      choose(active);
    }
  };

  return (
    <div className="search-everything" ref={root}>
      <label className="search-everything__field" ref={field}>
        <Search />
        <input
          ref={input}
          type="search"
          className={SEARCH_EVERYTHING_INPUT_CLASS}
          placeholder={t('search.placeholder')}
          aria-label={t('search.placeholder')}
          aria-keyshortcuts="Control+K /"
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={showList && options.length > 0 ? listId : undefined}
          aria-activedescendant={
            showList && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined
          }
          maxLength={200}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
      </label>
      {open && (
        <div
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest('a')) setOpen(false);
          }}
          className="search-everything__panel"
          ref={panel.list}
          style={panel.placement}
        >
          <div className="search-everything__ask-row">
            <button type="button" aria-haspopup="dialog" onClick={askAssistant}>
              {trimmed ? t('ask.askThis') : t('ask.openAssistant')}
            </button>
          </div>
          {showList ? (
            <SearchResultList
              listId={listId}
              query={trimmed}
              words={words}
              sections={sections}
              activeIndex={activeIndex}
              onChoose={choose}
            />
          ) : (
            <p className="search-everything__empty">{t('ask.searchHint')}</p>
          )}
        </div>
      )}
    </div>
  );
}
