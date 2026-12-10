// The body every tab of the Configurações panel shares: the title with what the list is for
// behind its "?", the "Adicionar …" button, a search that ignores accents, "Mostrar arquivados"
// and the rows. Archived items are hidden
// until asked for, as they are in the pickers. Usuários words it as inactive people instead.
// With `columns` the rows are a table under column headers (Usuários and Tipos: each row is a <tr>);
// without, a list of <li>. With `sort` too, every heading sorts the table (SortableHeader.tsx); the
// tab puts `items` in that order. While `items` are on their way (undefined), the title, search and
// column headings draw at once with placeholder rows below them (owner request 2026-12-10,
// components/LoadingPlaceholder.tsx), and the rows take their place when they arrive.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SortableHeader, type SortDirection, type SortState } from '../lists/SortableHeader.js';
import { filterRows } from './listFilter.js';
import { SectionHeader } from './SectionHeader.js';
import { Toggle } from '../components/Toggle.js';
import { SettingsAddFormTarget } from './SettingsAddFormTarget.js';
import {
  LoadingStatus,
  PlaceholderListRows,
  PlaceholderTableRows,
} from '../components/LoadingPlaceholder.js';

/**
 * A column of a table list: its header, whether only screen readers hear it (actions), and which
 * way its first click sorts, when the table sorts.
 */
export type SettingsColumn<Key extends string = string> = {
  key: Key;
  label: string;
  isHidden?: boolean;
  firstDirection?: SortDirection;
};

/** The order the table is in, and what a click on a heading asks for. */
export type SettingsSort<Key extends string> = {
  current: SortState<Key>;
  onSort: (sort: SortState<Key>) => void;
};

export function SettingsList<T extends { id: string }, Key extends string = string>({
  title,
  hint,
  addForm,
  items: loadedItems,
  loadError = null,
  isArchived,
  searchText,
  emptyText,
  renderRow,
  archiveHint,
  showArchivedLabel,
  columns,
  sort,
  filters,
  showArchived: shownArchived,
  onShowArchivedChange,
}: {
  /** The tab's name ("Tipos"); in lower case it names the search box and the list. */
  title: string;
  /** What the list is for, behind the "?". */
  hint: string;
  /** The tab's AddForm; nothing for someone who may not add. */
  addForm: ReactNode;
  /** The rows' items; undefined while they are on their way, and placeholders show instead. */
  items: readonly T[] | undefined;
  /** Why the items could not be read, said in place of the rows. */
  loadError?: Error | null;
  isArchived: (item: T) => boolean;
  searchText: (item: T) => readonly (string | null)[];
  emptyText: string;
  renderRow: (item: T) => ReactNode;
  /** What archiving means here, after the hint; Usuários says what deactivating does instead. */
  archiveHint?: string;
  /** The toggle's text, like "Mostrar inativos (2)"; "Mostrar arquivados (2)" by default. */
  showArchivedLabel?: (count: number) => string;
  /** The column headers, when the rows are table rows. */
  columns?: readonly SettingsColumn<Key>[];
  /** Sortable headings (Usuários); `items` come already in this order. */
  sort?: SettingsSort<Key>;
  /** More filters beside the search (Usuários' team), applied by the tab to `items`. */
  filters?: ReactNode;
  /**
   * Whether archived items show, when the tab needs to know (Usuários loads each shown person's
   * week); kept here otherwise.
   */
  showArchived?: boolean;
  onShowArchivedChange?: (show: boolean) => void;
}) {
  const { t } = useTranslation();
  const listName = title.toLocaleLowerCase('pt-BR');
  const [query, setQuery] = useState('');
  const [addFormTarget, setAddFormTarget] = useState<HTMLDivElement | null>(null);
  const [ownShowArchived, setOwnShowArchived] = useState(false);
  const showArchived = shownArchived ?? ownShowArchived;
  const setShowArchived = onShowArchivedChange ?? setOwnShowArchived;
  const isLoading = loadedItems === undefined;
  const items = loadedItems ?? NO_ITEMS;
  const archivedCount = items.filter(isArchived).length;
  const rows = filterRows(items, { query, showArchived, isArchived, searchText });

  return (
    <SettingsAddFormTarget.Provider value={addFormTarget}>
      <div className="settings-list">
        <SectionHeader
          title={title}
          help={
            <>
              <p>{hint}</p>
              <p>{archiveHint ?? t('settings.archiveHint')}</p>
            </>
          }
          action={addForm || undefined}
        />
        <div className="settings-list__toolbar">
          <input
            type="search"
            className="input settings-list__search"
            placeholder={t('settings.search')}
            aria-label={t('settings.searchIn', { list: listName })}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {filters}
          {archivedCount > 0 && (
            <Toggle
              className="settings-list__archived"
              checked={showArchived}
              onChange={setShowArchived}
            >
              {showArchivedLabel
                ? showArchivedLabel(archivedCount)
                : t('settings.showArchived', { count: archivedCount })}
            </Toggle>
          )}
          {isLoading && !loadError && <LoadingStatus />}
          {!isLoading && (
            <span className="settings-list__count" role="status">
              {t('settings.shown', { count: rows.length })}
            </span>
          )}
        </div>
        <div className="settings-list__add-form" ref={setAddFormTarget} />
        {isLoading && (
          <LoadingRows label={listName} columns={columns} sort={sort} error={loadError} />
        )}
        {!isLoading && rows.length > 0 && columns && (
          <SettingsTable label={listName} columns={columns} sort={sort}>
            {rows.map(renderRow)}
          </SettingsTable>
        )}
        {!isLoading && rows.length > 0 && !columns && (
          <ul className="settings-list__rows" aria-label={listName}>
            {rows.map(renderRow)}
          </ul>
        )}
        {!isLoading && rows.length === 0 && (
          <p className="settings-list__empty">
            {query.trim() === '' ? emptyText : t('settings.noMatch', { query: query.trim() })}
          </p>
        )}
      </div>
    </SettingsAddFormTarget.Provider>
  );
}

const NO_ITEMS: readonly never[] = [];

/**
 * Where the rows will be while they come: the table's real headings over placeholder rows, or a
 * list of placeholder rows; or, when they could not be read, why.
 */
function LoadingRows<Key extends string>({
  label,
  columns,
  sort,
  error,
}: {
  label: string;
  columns: readonly SettingsColumn<Key>[] | undefined;
  sort: SettingsSort<Key> | undefined;
  error: Error | null;
}) {
  const { t } = useTranslation();
  if (error) {
    return (
      <p className="error-text" role="alert">
        {t('app.error')}
      </p>
    );
  }
  if (columns) {
    return (
      <SettingsTable label={label} columns={columns} sort={sort} isBusy>
        <PlaceholderTableRows columns={columns} />
      </SettingsTable>
    );
  }
  return (
    <ul className="settings-list__rows" aria-label={label} aria-busy="true">
      <PlaceholderListRows rowClassName="settings-row" />
    </ul>
  );
}

function SettingsTable<Key extends string>({
  label,
  columns,
  sort,
  isBusy = false,
  children,
}: {
  label: string;
  columns: readonly SettingsColumn<Key>[];
  sort: SettingsSort<Key> | undefined;
  /** While placeholder rows stand in for the real ones. */
  isBusy?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="settings-table-frame">
      <table className="settings-table" aria-label={label} aria-busy={isBusy}>
        <colgroup>
          {columns.map((column) => (
            <col key={column.key} className={`settings-table__column--${column.key}`} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((column) =>
              sort && !column.isHidden ? (
                <SortableHeader
                  key={column.key}
                  columnKey={column.key}
                  label={column.label}
                  current={sort.current}
                  onSort={sort.onSort}
                  firstDirection={column.firstDirection}
                />
              ) : (
                <th key={column.key} scope="col">
                  {column.isHidden ? (
                    <span className="visually-hidden">{column.label}</span>
                  ) : (
                    column.label
                  )}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
