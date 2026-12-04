// The body every tab of the Configurações panel shares: the title with what the list is for
// behind its "?", the "Adicionar …" button, a search that ignores accents, "Mostrar arquivados"
// and the rows. Archived items are hidden
// until asked for, as they are in the pickers. Usuários words it as inactive people instead.
// With `columns` the rows are a table under column headers (Usuários and Tipos: each row is a <tr>);
// without, a list of <li>.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { filterRows } from './listFilter.js';
import { SectionHeader } from './SectionHeader.js';
import { Toggle } from '../components/Toggle.js';
import { SettingsAddFormTarget } from './SettingsAddFormTarget.js';

/** A column of a table list: its header, and whether only screen readers hear it (actions). */
export type SettingsColumn = { key: string; label: string; isHidden?: boolean };

export function SettingsList<T extends { id: string }>({
  title,
  hint,
  addForm,
  items,
  isArchived,
  searchText,
  emptyText,
  renderRow,
  archiveHint,
  showArchivedLabel,
  columns,
  filters,
}: {
  /** The tab's name ("Tipos"); in lower case it names the search box and the list. */
  title: string;
  /** What the list is for, behind the "?". */
  hint: string;
  /** The tab's AddForm; nothing for someone who may not add. */
  addForm: ReactNode;
  items: readonly T[];
  isArchived: (item: T) => boolean;
  searchText: (item: T) => readonly (string | null)[];
  emptyText: string;
  renderRow: (item: T) => ReactNode;
  /** What archiving means here, after the hint; Usuários says what deactivating does instead. */
  archiveHint?: string;
  /** The toggle's text, like "Mostrar inativos (2)"; "Mostrar arquivados (2)" by default. */
  showArchivedLabel?: (count: number) => string;
  /** The column headers, when the rows are table rows. */
  columns?: readonly SettingsColumn[];
  /** More filters beside the search (Usuários' team), applied by the tab to `items`. */
  filters?: ReactNode;
}) {
  const { t } = useTranslation();
  const listName = title.toLocaleLowerCase('pt-BR');
  const [query, setQuery] = useState('');
  const [addFormTarget, setAddFormTarget] = useState<HTMLDivElement | null>(null);
  const [showArchived, setShowArchived] = useState(false);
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
          <span className="settings-list__count" role="status">
            {t('settings.shown', { count: rows.length })}
          </span>
        </div>
        <div className="settings-list__add-form" ref={setAddFormTarget} />
        {rows.length > 0 && columns && (
          <SettingsTable label={listName} columns={columns}>
            {rows.map(renderRow)}
          </SettingsTable>
        )}
        {rows.length > 0 && !columns && (
          <ul className="settings-list__rows" aria-label={listName}>
            {rows.map(renderRow)}
          </ul>
        )}
        {rows.length === 0 && (
          <p className="settings-list__empty">
            {query.trim() === '' ? emptyText : t('settings.noMatch', { query: query.trim() })}
          </p>
        )}
      </div>
    </SettingsAddFormTarget.Provider>
  );
}

function SettingsTable({
  label,
  columns,
  children,
}: {
  label: string;
  columns: readonly SettingsColumn[];
  children: ReactNode;
}) {
  return (
    <div className="settings-table-frame">
      <table className="settings-table" aria-label={label}>
        <colgroup>
          {columns.map((column) => (
            <col key={column.key} className={`settings-table__column--${column.key}`} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col">
                {column.isHidden ? (
                  <span className="visually-hidden">{column.label}</span>
                ) : (
                  column.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
