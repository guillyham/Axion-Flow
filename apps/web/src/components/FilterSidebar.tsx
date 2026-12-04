// The board's filter sidebar, left of the columns (l-dark.html, board.dc.html): "Filtros · 2
// ativos" and ‹ to collapse it; "Visualização salva…" and "Buscar campo"; a chip per active
// field, each with × to remove it; the collapsible sections of fields (filterFields.ts); then
// "Limpar filtros" in the header and "Salvar visualização" below. Collapsed, a narrow rail has the filter
// button, its count, and FILTROS written downwards (CollapsedFilters).
// Saved views have no backend yet (pending/board.ts): their list is empty and saving waits.
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FILTER_SECTIONS,
  fieldMatches,
  SECTIONS_OPEN_AT_FIRST,
  type FilterFieldSpec,
  type FilterSection,
} from '../board/filterFields.js';
import {
  activeFieldCount,
  DATE_WINDOWS,
  NO_FILTERS,
  type BoardFilters,
  type DateWindow,
  type ListField,
} from '../board/filters.js';
import { filterChoices, saveView, savedViews } from '../pending/board.js';
import { FilterField, type FilterChoice } from './FilterField.js';
import { ChevronDownSmall, Close, FilterLines } from './icons.js';
import { FilterPanel, type ScreenFilter } from './FilterPanel.js';
import { moveFocusWithArrows, useFixedMenu } from './PopoverMenu.js';

/** The values the real list fields offer: people, projects, types and the board's columns. */
export type FilterChoices = Partial<Record<ListField, readonly FilterChoice[]>>;

/** What one field shows and does, whatever its kind. */
type FieldView = {
  label: string;
  anyLabel: string;
  choices: readonly FilterChoice[];
  selectedIds: readonly string[];
  multiple: boolean;
  onChange: (ids: string[]) => void;
};

function useFieldView(
  filters: BoardFilters,
  choices: FilterChoices,
  onChange: (filters: BoardFilters) => void,
) {
  const { t } = useTranslation();
  return (spec: FilterFieldSpec): FieldView => {
    const label = t(`filters.fields.${spec.key}`);
    const anyLabel = t(`filters.any.${spec.any}`);
    if (spec.kind === 'list') {
      return {
        label,
        anyLabel,
        choices:
          spec.key === 'urgentValues' && choices.urgentValues === undefined
            ? [
                { id: 'true', name: t('filters.urgentYes') },
                { id: 'false', name: t('filters.urgentNo') },
              ]
            : (choices[spec.key] ?? []),
        selectedIds: filters[spec.key] ?? [],
        multiple: spec.key !== 'urgentValues',
        onChange: (ids) => onChange({ ...filters, [spec.key]: ids }),
      };
    }
    if (spec.kind === 'date') {
      const picked = filters.dates[spec.key];
      return {
        label,
        anyLabel,
        choices: DATE_WINDOWS[spec.key].map((window) => ({
          id: window,
          name: t(`filters.windows.${window}`),
        })),
        selectedIds: picked === undefined ? [] : [picked],
        multiple: false,
        onChange: ([window]) => {
          const dates = { ...filters.dates };
          if (window === undefined) delete dates[spec.key];
          else dates[spec.key] = window as DateWindow;
          onChange({ ...filters, dates });
        },
      };
    }
    // Pending: nothing to pick yet beyond "Qualquer…", so nothing changes.
    return {
      label,
      anyLabel,
      choices: filterChoices(spec.key),
      selectedIds: [],
      multiple: true,
      onChange: () => {},
    };
  };
}

export function FilterSidebar({
  boardId,
  filters,
  choices,
  onChange,
  onCollapse,
  fields = [],
  onClear,
  hiddenFields = [],
  loadingChoices = false,
  choicesError = false,
  onRetryChoices,
}: {
  fields?: readonly ScreenFilter[];
  onClear?: (() => void) | undefined;
  boardId?: string;
  filters: BoardFilters;
  choices: FilterChoices;
  onChange: (filters: BoardFilters) => void;
  onCollapse: () => void;
  hiddenFields?: readonly ListField[];
  loadingChoices?: boolean;
  choicesError?: boolean;
  onRetryChoices?: () => void;
}) {
  const { t } = useTranslation();
  const viewOf = useFieldView(filters, choices, onChange);
  const activeCount = activeFieldCount(filters);

  return (
    <FilterPanel
      fields={fields}
      activeCount={activeCount}
      onCollapse={onCollapse}
      onClear={onClear ?? (() => onChange(NO_FILTERS))}
      top={
        <>
          {loadingChoices && (
            <p className="notice" role="status">
              {t('app.loading')}
            </p>
          )}
          {choicesError && (
            <p className="error-text" role="alert">
              {t('filters.lookupFailed')}{' '}
              {onRetryChoices && (
                <button type="button" className="link-button" onClick={onRetryChoices}>
                  {t('filters.retryLookup')}
                </button>
              )}
            </p>
          )}
          {boardId && <SavedViewPicker boardId={boardId} />}
          <ActiveChips viewOf={viewOf} />
        </>
      }
      footer={
        boardId && (
          <button type="button" className="filters__save" onClick={() => saveView(boardId)}>
            {t('filters.save')}
          </button>
        )
      }
    >
      {(query) => {
        const sections = FILTER_SECTIONS.map((section) => ({
          ...section,
          fields: section.fields.filter((spec) => {
            if (spec.kind === 'pending') return false;
            if (spec.kind === 'list' && hiddenFields.includes(spec.key)) return false;
            return fieldMatches(viewOf(spec).label, query);
          }),
        })).filter((section) => section.fields.length > 0);
        return (
          <>
            {sections.length === 0 &&
              fields
                .filter((field) => !field.quick)
                .every((field) => !fieldMatches(field.label, query)) && (
                <p className="filters__empty">{t('filters.noFieldMatch')}</p>
              )}
            {sections.map((section) => (
              <FilterSectionBlock
                key={section.id}
                section={section}
                viewOf={viewOf}
                forceOpen={query.trim() !== ''}
              />
            ))}
          </>
        );
      }}
    </FilterPanel>
  );
}

/** "Visualização salva…": the board's saved views (none until they have a backend). */
function SavedViewPicker({ boardId }: { boardId: string }) {
  const { t } = useTranslation();
  const menu = useFixedMenu();
  const views = savedViews(boardId);
  return (
    <div className="filters__views" ref={menu.root} onKeyDown={menu.onKeyDown}>
      <button
        type="button"
        ref={menu.button}
        className="filters__view-button"
        aria-label={t('filters.savedViewLabel')}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? menu.menuId : undefined}
        onClick={menu.toggle}
      >
        <span>{t('filters.savedView')}</span>
        <ChevronDownSmall />
      </button>
      {menu.open && (
        <div
          className="menu filters__view-list"
          role="menu"
          id={menu.menuId}
          aria-label={t('filters.savedViewLabel')}
          ref={menu.list}
          style={menu.placement}
          onKeyDown={moveFocusWithArrows}
        >
          {views.length === 0 && (
            <button type="button" role="menuitem" className="menu__item" disabled>
              {t('filters.noSavedViews')}
            </button>
          )}
          {views.map((view, index) => (
            <button
              key={view.id}
              type="button"
              role="menuitem"
              className="menu__item"
              autoFocus={index === 0}
              onClick={() => menu.setOpen(false)}
            >
              {view.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A chip per field that filters ("Responsável: Você, Ana Lima"), × removes it. */
function ActiveChips({ viewOf }: { viewOf: (spec: FilterFieldSpec) => FieldView }) {
  const { t } = useTranslation();
  const active = FILTER_SECTIONS.flatMap((section) => section.fields)
    .map(viewOf)
    .filter((view) => view.selectedIds.length > 0);
  if (active.length === 0) return null;
  return (
    <ul className="filters__chips" aria-label={t('filters.activeList')}>
      {active.map((view) => {
        const names = view.choices
          .filter((choice) => view.selectedIds.includes(choice.id))
          .map((choice) => choice.name)
          .join(', ');
        const chip = t('filters.chip', { field: view.label, value: names });
        return (
          <li key={view.label} className="filters__chip">
            <span>{chip}</span>
            <button
              type="button"
              className="filters__chip-remove"
              aria-label={t('filters.removeChip', { chip })}
              onClick={() => view.onChange([])}
            >
              <Close />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** One section: its title, how many of its fields filter, and its fields when open. */
function FilterSectionBlock({
  section,
  viewOf,
  forceOpen,
}: {
  section: FilterSection;
  viewOf: (spec: FilterFieldSpec) => FieldView;
  /** While "Buscar campo" has text, every section with a matching field shows it. */
  forceOpen: boolean;
}) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(SECTIONS_OPEN_AT_FIRST.includes(section.id));
  const views = section.fields.map(viewOf);
  const activeCount = views.filter((view) => view.selectedIds.length > 0).length;
  const shown = isOpen || forceOpen;
  const bodyId = useId();
  return (
    <section className="filter-section">
      <h3 className="filter-section__heading">
        <button
          type="button"
          className="filter-section__toggle"
          aria-expanded={shown}
          aria-controls={bodyId}
          onClick={() => setIsOpen(!shown)}
        >
          <span className={shown ? 'filter-section__arrow' : 'filter-section__arrow is-closed'}>
            <ChevronDownSmall />
          </span>
          <span className="filter-section__title">{t(`filters.sections.${section.id}`)}</span>
          {activeCount > 0 && (
            <span className="filter-section__count">
              {t('filters.active', { count: activeCount })}
            </span>
          )}
        </button>
      </h3>
      {shown && (
        <div className="filter-section__fields" id={bodyId}>
          {views.map((view) => (
            <FilterField key={view.label} {...view} />
          ))}
        </div>
      )}
    </section>
  );
}

/** The collapsed sidebar: a button that opens it again, with the count of active fields. */
export function CollapsedFilters({
  activeCount,
  onExpand,
}: {
  activeCount: number;
  onExpand: () => void;
}) {
  const { t } = useTranslation();
  return (
    <aside className="filters filters--collapsed" aria-label={t('filters.collapsedLabel')}>
      <button
        type="button"
        className="filters__expand"
        aria-label={t('filters.expand', { count: activeCount })}
        title={t('filters.expandTitle')}
        onClick={onExpand}
      >
        <FilterLines />
        {activeCount > 0 && (
          <span className="filters__badge" aria-hidden="true">
            {activeCount}
          </span>
        )}
      </button>
      <button
        type="button"
        className="filters__rail-label"
        aria-hidden="true"
        tabIndex={-1}
        onClick={onExpand}
      >
        {t('filters.title')}
      </button>
    </aside>
  );
}
