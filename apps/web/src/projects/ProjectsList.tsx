// The projects list under Todos os projetos and on a client's page (the same list, kept to the
// client): a filter (all / open / closed), Buscar, how many there are with the page arrows, the
// eye to choose the columns, and the table. The screen owns the view (it lives in the address).
import { QuickFilters, type ScreenFilter } from '../components/QuickFilters.js';
import { DEFAULT_PROJECT_LIST_COLUMNS } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ColumnChooser } from '../lists/ColumnChooser.js';
import { shownColumns } from '../lists/columns.js';
import { isTotalColumn } from '../lists/TotalCell.js';
import { ScreenFilters } from '../components/ScreenFilters.js';
import { ListFilter, RangeAndPager, SearchBox } from '../lists/ListControls.js';
import { pageCount, pageRange } from '../lists/listNumbers.js';
import { can } from '../permissions/can.js';
import { usePreferences } from '../preferences.js';
import { meQuery, projectSummariesQuery } from '../queries.js';
import type { ProjectListView } from './listSearch.js';
import { CHOOSABLE_PROJECT_COLUMNS, ProjectsTable } from './ProjectsTable.js';
import { encodeProjectFilters, readProjectFilters } from './projectFilters.js';
import { useProjectFilterFields } from './useProjectFilterFields.js';

export function ProjectsList({
  view,
  clientId,
  onView,
}: {
  view: ProjectListView;
  /** Keeps one client's projects (the client's page). */
  clientId?: string;
  /** A change of the view; any change but the page itself starts again from page 1. */
  onView: (view: ProjectListView) => void;
}) {
  const { t } = useTranslation();
  const { preferences, update } = usePreferences();
  const shown = shownColumns(
    preferences.projectListColumns,
    DEFAULT_PROJECT_LIST_COLUMNS,
    CHOOSABLE_PROJECT_COLUMNS,
  );
  // Adding up every task of the page is most of the request's time: only while a total shows.
  const totals = shown.some(isTotalColumn) ? 'with' : 'without';
  const list = useQuery(projectSummariesQuery({ ...view, clientId, totals }));
  const me = useQuery(meQuery).data;
  const canEdit = me !== undefined && can(me, 'lists.clients_and_projects');

  const show = useCallback(
    (changes: Partial<ProjectListView>) => onView({ ...view, page: 1, ...changes }),
    [view, onView],
  );
  const onSearch = useCallback((search: string) => show({ search }), [show]);
  const fieldFilters = useProjectFilterFields(readProjectFilters(view.fields), (next) =>
    show({ fields: encodeProjectFilters(next) }),
  );

  const page = list.data;
  const range = page ? pageRange(page.page, page.pageSize, page.total) : null;

  const screenFields: ScreenFilter[] = [
    {
      key: 'status',
      quick: true,
      label: `${t('projects.filterLabel')} ${t('projects.column.isOpen')}`,
      active: view.filter !== 'all',
      control: (
        <ListFilter
          label={t('projects.filterLabel')}
          value={view.filter}
          options={(['all', 'open', 'closed'] as const).map((value) => ({
            value,
            label: t(`projects.filter.${value}`),
          }))}
          onChange={(filter) => show({ filter })}
        />
      ),
    },
    {
      key: 'search',
      quick: true,
      label: `${t('projects.searchLabel')} ${t('projects.column.name')}`,
      active: view.search !== '',
      control: (
        <SearchBox label={t('projects.searchLabel')} initial={view.search} onSearch={onSearch} />
      ),
    },
    ...fieldFilters,
  ];

  return (
    <ScreenFilters
      fields={screenFields}
      onClear={() => show({ filter: 'all', search: '', fields: '' })}
    >
      <div className="list-toolbar">
        <QuickFilters fields={screenFields} />
        {range && (
          <RangeAndPager
            text={range.total === 0 ? t('projects.rangeEmpty') : t('projects.range', range)}
            page={page!.page}
            pageCount={pageCount(page!.pageSize, page!.total)}
            onPage={(next) => onView({ ...view, page: next })}
          />
        )}
        <ColumnChooser
          every={CHOOSABLE_PROJECT_COLUMNS}
          shown={shown}
          labelOf={(column) => t(`projects.column.${column}`)}
          onChange={(columns) => update({ projectListColumns: columns }, { immediate: true })}
        />
      </div>
      {list.isPending && (
        <p className="visually-hidden" role="status">
          {t('projects.loading')}
        </p>
      )}
      {list.isError && (
        <p className="error-text" role="alert">
          {t('app.error')}
        </p>
      )}
      {/* Drawn at once, with grey rows until the page comes; left out only when it failed. */}
      {(page !== undefined || !list.isError) && (
        <ProjectsTable
          projects={page?.items}
          shown={shown}
          sort={{ sort: view.sort, direction: view.direction }}
          onSort={(sort) => show(sort)}
          canEdit={canEdit}
        />
      )}
    </ScreenFilters>
  );
}
