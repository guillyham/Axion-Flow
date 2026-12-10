// Empresa › Clientes: Todos os clientes, every client the person can see (GET /clients/summaries),
// in the Fluxo list style. A client is a folder of projects: each row
// adds up its projects' tasks (only those the person sees), and its name opens its projects. The
// view lives in the address (clientListView.ts); the columns are the person's choice (the eye).
import { QuickFilters, type ScreenFilter } from '../components/QuickFilters.js';
import { DEFAULT_CLIENT_LIST_COLUMNS } from '@rr/shared';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { AppShell } from '../components/AppShell.js';
import { ColumnChooser } from '../lists/ColumnChooser.js';
import { shownColumns } from '../lists/columns.js';
import { ScreenFilters } from '../components/ScreenFilters.js';
import { ListFilter, RangeAndPager, SearchBox } from '../lists/ListControls.js';
import { pageCount, pageRange } from '../lists/listNumbers.js';
import { usePreferences } from '../preferences.js';
import { clientSummariesQuery, meQuery } from '../queries.js';
import { clientViewFrom, clientViewSearch, type ClientListView } from './clientListView.js';
import { CHOOSABLE_CLIENT_COLUMNS, ClientsTable } from './ClientsTable.js';

export function ClientsScreen() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const view = clientViewFrom(useSearch({ from: '/authed/clientes' }));
  const navigate = useNavigate();
  const { preferences, update } = usePreferences();
  const list = useQuery(clientSummariesQuery(view));
  const shown = shownColumns(
    preferences.clientListColumns,
    DEFAULT_CLIENT_LIST_COLUMNS,
    CHOOSABLE_CLIENT_COLUMNS,
  );

  const go = useCallback(
    (next: ClientListView) =>
      void navigate({ to: '/clientes', search: clientViewSearch(next), replace: true }),
    [navigate],
  );
  const show = useCallback(
    (changes: Partial<ClientListView>) => go({ ...view, page: 1, ...changes }),
    [view, go],
  );
  const onSearch = useCallback((search: string) => show({ search }), [show]);
  const page = list.data;
  const range = page ? pageRange(page.page, page.pageSize, page.total) : null;

  const screenFields: ScreenFilter[] = [
    {
      key: 'status',
      quick: true,
      label: t('projects.filterLabel'),
      active: view.filter !== 'all',
      control: (
        <ListFilter
          label={t('projects.filterLabel')}
          value={view.filter}
          options={(['all', 'active', 'inactive'] as const).map((value) => ({
            value,
            label: t(`clients.filter.${value}`),
          }))}
          onChange={(filter) => show({ filter })}
        />
      ),
    },
    {
      key: 'search',
      quick: true,
      label: t('clients.searchLabel'),
      active: view.search !== '',
      control: (
        <SearchBox label={t('clients.searchLabel')} initial={view.search} onSearch={onSearch} />
      ),
    },
  ];

  return (
    <AppShell me={me}>
      <main className="page projects-page">
        <div className="projects-page__header">
          <h1 className="page-title projects-page__title">{t('clients.title')}</h1>
        </div>
        <ScreenFilters fields={screenFields} onClear={() => show({ filter: 'all', search: '' })}>
          <div className="list-toolbar">
            <QuickFilters fields={screenFields} />
            {range && (
              <RangeAndPager
                text={range.total === 0 ? t('clients.rangeEmpty') : t('clients.range', range)}
                page={page!.page}
                pageCount={pageCount(page!.pageSize, page!.total)}
                onPage={(next) => go({ ...view, page: next })}
              />
            )}
            <ColumnChooser
              every={CHOOSABLE_CLIENT_COLUMNS}
              shown={shown}
              labelOf={(column) => t(`clients.column.${column}`)}
              onChange={(columns) => update({ clientListColumns: columns }, { immediate: true })}
            />
          </div>
          {list.isError && (
            <p className="error-text" role="alert">
              {t('app.error')}
            </p>
          )}
          {/* Its headings at once, over placeholder rows while the page comes. */}
          {!list.isError && (
            <ClientsTable
              clients={page?.items}
              shown={shown}
              sort={{ sort: view.sort, direction: view.direction }}
              onSort={(sort) => show(sort)}
            />
          )}
        </ScreenFilters>
      </main>
    </AppShell>
  );
}
