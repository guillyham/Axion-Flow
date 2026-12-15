// List controls: labelled filters (a searchable select, SelectField.tsx) and debounced searches
// for the shared sidebar, and the content toolbar's row count and page arrows.
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Search } from '../components/icons.js';
import { SelectField } from '../components/SelectField.js';

/** How long typing must pause before a search is asked for. */
const SEARCH_DELAY_MS = 300;

/** A small "FILTRO" label over a searchable select of the list's views. */
export function ListFilter<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
}) {
  const id = useId();
  return (
    <div className="list-filter">
      <label className="list-filter__label" htmlFor={id}>
        {label}
      </label>
      <SelectField
        id={id}
        label={label}
        className="list-filter__select"
        value={value}
        choices={options}
        onChange={(chosen) => onChange(chosen as Value)}
      />
    </div>
  );
}

/**
 * Buscar: what is typed shows at once, and `onSearch` gets it once typing pauses, so a list is not
 * asked for on every key.
 */
export function SearchBox({
  label,
  initial = '',
  onSearch,
}: {
  label: string;
  initial?: string;
  onSearch: (text: string) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(initial);
  const [previousInitial, setPreviousInitial] = useState(initial);
  const searched = useRef(initial);
  if (previousInitial !== initial) {
    setPreviousInitial(initial);
    // A URL/history change replaces the search; acknowledging our own debounce keeps typing.
    if (initial !== searched.current) {
      searched.current = initial;
      setText(initial);
    }
  }
  useEffect(() => {
    const wanted = text.trim();
    if (wanted === searched.current) return;
    // The screen being left stays drawn until the next one has loaded (components/lazyPart.ts):
    // a search still waiting then would take the person back here, so it is dropped.
    const typedOn = window.location.pathname;
    const timer = window.setTimeout(() => {
      if (window.location.pathname !== typedOn) return;
      searched.current = wanted;
      onSearch(wanted);
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text, onSearch]);

  return (
    <label className="list-search">
      <Search />
      <input
        className="list-search__input"
        type="search"
        aria-label={label}
        placeholder={t('projects.search')}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
    </label>
  );
}

/** "1-24 de 737 projetos" and the arrows to the pages before and after. */
export function RangeAndPager({
  text,
  page,
  pageCount,
  onPage,
}: {
  text: string;
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <nav className="list-pager" aria-label={t('projects.pager.label')}>
      <span className="list-pager__range" role="status">
        {text}
      </span>
      {pageCount > 1 && (
        <>
          <button
            type="button"
            className="icon-button list-pager__arrow"
            aria-label={t('projects.pager.previous')}
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="icon-button list-pager__arrow"
            aria-label={t('projects.pager.next')}
            disabled={page >= pageCount}
            onClick={() => onPage(page + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </>
      )}
    </nav>
  );
}
