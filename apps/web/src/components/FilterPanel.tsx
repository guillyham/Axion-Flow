// Shared filter chrome; each screen supplies its own fields and clearing action.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { fieldMatches } from '../board/filterFields.js';
import { ChevronLeft, Close, FilterLines, Search } from './icons.js';

export type ScreenFilter = {
  key: string;
  label: string;
  active: boolean;
  control: ReactNode;
  /** Count and clear this field here, but render its control through QuickFilters in the toolbar. */
  quick?: boolean;
};

export function FilterPanel({
  fields = [],
  activeCount = 0,
  onClear,
  onCollapse,
  top,
  footer,
  children,
}: {
  fields?: readonly ScreenFilter[];
  activeCount?: number;
  onClear: () => void;
  onCollapse: () => void;
  top?: ReactNode;
  footer?: ReactNode;
  children?: (query: string) => ReactNode;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [reset, setReset] = useState(0);
  const count = activeCount + fields.filter((field) => field.active).length;
  const advancedFields = fields.filter((field) => !field.quick);
  const clear = () => {
    onClear();
    // Remount debounced controls so Clear also cancels text not yet submitted.
    setReset((value) => value + 1);
  };
  return (
    <aside className="filters" aria-label={t('filters.title')}>
      <div className="filters__header">
        <FilterLines />
        <h2 className="filters__title">{t('filters.title')}</h2>
        <span className="filters__count">{t('filters.active', { count })}</span>
        <button
          type="button"
          className="filters__clear filters__clear--header"
          aria-label={t('filters.clear')}
          title={t('filters.clear')}
          onClick={clear}
        >
          <Close />
        </button>
        <button
          type="button"
          className="filters__collapse"
          aria-label={t('filters.collapse')}
          title={t('filters.collapse')}
          onClick={onCollapse}
        >
          <ChevronLeft />
        </button>
      </div>
      <div className="filters__top">
        <label className="filters__search">
          <Search />
          <input
            type="search"
            aria-label={t('filters.searchFieldLabel')}
            placeholder={t('filters.searchField')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {top}
      </div>
      <div className="filters__sections">
        {/* Keep searches mounted when finding fields; pending input must not disappear. */}
        <div key={reset} className="filters__screen-fields">
          {advancedFields.map((field) => (
            <div key={field.key} hidden={!fieldMatches(field.label, query)}>
              {field.control}
            </div>
          ))}
        </div>
        {children?.(query)}
        {!children && advancedFields.every((field) => !fieldMatches(field.label, query)) && (
          <p className="filters__empty">{t('filters.noFieldMatch')}</p>
        )}
      </div>
      {footer && <div className="filters__footer">{footer}</div>}
    </aside>
  );
}
