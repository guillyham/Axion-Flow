// Configurações › Log de atividades (owner request 2026-12-10, like Runrun.it's "Log de
// atividades"), for administrators only (settings/permissions.ts; the server answers 404 to
// everyone else): what was done to the company, read from its permanent history. A table of
// Usuário, Data, Ação and Descrição, newest first, 25 a page with "1–25 de N logs", Data sorting
// either way, and filters by person, Ação and period. Paging, sorting and filtering are the
// server's (`GET /activity-log`): production has hundreds of thousands of events.
import {
  activityLogScreenActions,
  ACTIVITY_LOG_SYSTEM_ACTOR,
  type ActivityLogAction,
  type ActivityLogQuery,
  type ActivityLogResponse,
} from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingStatus, PlaceholderTableRows } from '../components/LoadingPlaceholder.js';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import { SortableHeader, type SortState } from '../lists/SortableHeader.js';
import { activityLogQuery, usersQuery } from '../queries.js';
import { actorText, descriptionText, logDateText, pageRange } from './activityLog.js';
import { SectionHeader } from './SectionHeader.js';

/** What the filters ask for; the page and the order go with them to the server. */
type Filters = Pick<ActivityLogQuery, 'action' | 'actor' | 'from' | 'to'>;

const NO_FILTERS: Filters = {};
const COLUMNS = ['user', 'date', 'action', 'description'] as const;

export function ActivityLogTab() {
  const { t } = useTranslation();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<ActivityLogQuery['sort']>('newest');
  const [page, setPage] = useState(1);
  const log = useQuery(activityLogQuery({ page, sort, ...filters }));

  // Every change of filter or order starts again from the first page.
  const changeFilters = (next: Filters) => {
    setFilters(next);
    setPage(1);
  };
  const changeSort = (next: ActivityLogQuery['sort']) => {
    setSort(next);
    setPage(1);
  };

  return (
    <div className="settings-list activity-log">
      <SectionHeader title={t('settings.tabs.activity')} help={t('activityLog.hint')} />
      <ActivityLogFilters filters={filters} onChange={changeFilters} />
      {log.error ? (
        <p className="error-text" role="alert">
          {t('app.error')}
        </p>
      ) : (
        <ActivityLogTable log={log.data} sort={sort} onSort={changeSort} />
      )}
      {log.data && <ActivityLogPages log={log.data} isPending={log.isFetching} onPage={setPage} />}
    </div>
  );
}

// The captions are spans beside the fields, not <label>s around them: such a label would click
// the field again when an option of its list is clicked (as in Erros).
function ActivityLogFilters({
  filters,
  onChange,
}: {
  filters: Filters;
  onChange: (filters: Filters) => void;
}) {
  const { t } = useTranslation();
  const people = useQuery(usersQuery);
  const personChoices: SelectChoice[] = [
    { value: '', label: t('activityLog.filters.allPeople') },
    { value: ACTIVITY_LOG_SYSTEM_ACTOR, label: t('activityLog.filters.system') },
    ...(people.data ?? []).map((person) => ({ value: person.id, label: person.name })),
  ];
  const actionChoices: SelectChoice[] = [
    { value: '', label: t('activityLog.filters.allActions') },
    ...activityLogScreenActions.map((action) => ({
      value: action,
      label: t(`activityLog.actions.${action}`),
    })),
  ];
  /** The filters with `key` set, or taken off when emptied. */
  const withFilter = (key: keyof Filters, value: string): Filters => {
    const next = { ...filters };
    if (value === '') delete next[key];
    // The Ação field offers only the actions, so its value is one of them.
    else next[key] = value as ActivityLogAction;
    return next;
  };
  const hasFilters = Object.keys(filters).length > 0;

  return (
    <div className="settings-list__toolbar activity-log__filters">
      <div className="activity-log__filter">
        <span>{t('activityLog.filters.person')}</span>
        <SelectField
          label={t('activityLog.filters.person')}
          value={filters.actor ?? ''}
          choices={personChoices}
          onChange={(value) => onChange(withFilter('actor', value))}
        />
      </div>
      <div className="activity-log__filter activity-log__filter--action">
        <span>{t('activityLog.filters.action')}</span>
        <SelectField
          label={t('activityLog.filters.action')}
          value={filters.action ?? ''}
          choices={actionChoices}
          onChange={(value) => onChange(withFilter('action', value))}
        />
      </div>
      <DayFilter
        label={t('activityLog.filters.from')}
        value={filters.from}
        max={filters.to}
        onChange={(value) => onChange(withFilter('from', value))}
      />
      <DayFilter
        label={t('activityLog.filters.to')}
        value={filters.to}
        min={filters.from}
        onChange={(value) => onChange(withFilter('to', value))}
      />
      {hasFilters && (
        <button type="button" className="button button--quiet" onClick={() => onChange(NO_FILTERS)}>
          {t('activityLog.filters.clear')}
        </button>
      )}
    </div>
  );
}

/** One end of the period, a day of the company's calendar. */
function DayFilter({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string | undefined;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="activity-log__filter">
      <span aria-hidden="true">{label}</span>
      <input
        type="date"
        className="input activity-log__day"
        aria-label={label}
        value={value ?? ''}
        min={min}
        max={max}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function ActivityLogTable({
  log,
  sort,
  onSort,
}: {
  log: ActivityLogResponse | undefined;
  sort: ActivityLogQuery['sort'];
  onSort: (sort: ActivityLogQuery['sort']) => void;
}) {
  const { t } = useTranslation();
  const dateSort: SortState<'date'> = {
    sort: 'date',
    direction: sort === 'oldest' ? 'asc' : 'desc',
  };
  if (log && log.items.length === 0) {
    return <p className="settings-list__empty">{t('activityLog.empty')}</p>;
  }
  return (
    <div className="settings-table-frame">
      <table
        className="settings-table activity-log__table"
        aria-label={t('activityLog.listLabel')}
        aria-busy={log === undefined}
      >
        <colgroup>
          {COLUMNS.map((column) => (
            <col key={column} className={`activity-log__column--${column}`} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{t('activityLog.columns.user')}</th>
            <SortableHeader
              columnKey="date"
              label={t('activityLog.columns.date')}
              current={dateSort}
              onSort={(next) => onSort(next.direction === 'asc' ? 'oldest' : 'newest')}
            />
            <th scope="col">{t('activityLog.columns.action')}</th>
            <th scope="col">{t('activityLog.columns.description')}</th>
          </tr>
        </thead>
        <tbody>
          {log === undefined ? (
            <PlaceholderTableRows columns={COLUMNS.length} />
          ) : (
            log.items.map((entry) => (
              <tr key={entry.id} className="settings-table__row">
                <td>{actorText(entry.actor, t)}</td>
                <td className="activity-log__date">
                  {logDateText(entry.occurredAt, log.timeZone)}
                </td>
                <td>{t(`activityLog.actions.${entry.action}`)}</td>
                <td className="activity-log__description">
                  {descriptionText(entry.description, t)}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      {log === undefined && <LoadingStatus />}
    </div>
  );
}

/** "1–25 de 1778 logs", with Anterior and Próxima. */
function ActivityLogPages({
  log,
  isPending,
  onPage,
}: {
  log: ActivityLogResponse;
  isPending: boolean;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  if (log.total === 0) return null;
  const pages = Math.max(1, Math.ceil(log.total / log.pageSize));
  return (
    <nav className="activity-log__pages" aria-label={t('activityLog.pages')}>
      <span role="status">{t('activityLog.records', pageRange(log))}</span>
      <button
        type="button"
        className="button button--quiet"
        disabled={isPending || log.page <= 1}
        onClick={() => onPage(log.page - 1)}
      >
        {t('activityLog.previous')}
      </button>
      <span>{t('activityLog.page', { page: log.page, pages })}</span>
      <button
        type="button"
        className="button button--quiet"
        disabled={isPending || log.page >= pages}
        onClick={() => onPage(log.page + 1)}
      >
        {t('activityLog.next')}
      </button>
    </nav>
  );
}
