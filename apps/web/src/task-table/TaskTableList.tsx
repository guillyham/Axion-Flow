// Task tables keep status, search and subtasks beside the count and pager. Advanced task fields
// share the collapsed sidebar; the screen owns the view and data.
import { QuickFilters, type ScreenFilter } from '../components/QuickFilters.js';
import type { TaskTablePage, TaskTableFilter } from '@rr/shared';
import type { UseQueryResult } from '@tanstack/react-query';
import { useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ListFilter, RangeAndPager, SearchBox } from '../lists/ListControls.js';
import { pageCount, pageRange } from '../lists/listNumbers.js';
import { TaskTable, type TaskTableColumn, type TaskTableSelection } from './TaskTable.js';
import type { TaskTableView } from './taskTableView.js';
import { readStoredFilters, withoutListFields, type ListField } from '../board/filters.js';
import { TaskListFilters } from '../components/TaskListFilters.js';

export function TaskTableList({
  view,
  onView,
  list,
  columns,
  filters,
  hasSubtasks,
  searchLabel,
  projectId,
  selection,
  actions,
}: {
  view: TaskTableView;
  /** A change of the view; any change but the page itself starts again from page 1. */
  onView: (view: TaskTableView) => void;
  list: UseQueryResult<TaskTablePage>;
  columns: readonly TaskTableColumn[];
  /** The filter's choices, in the order the place shows them. */
  filters: readonly TaskTableFilter[];
  /** Whether the Subtarefas control shows. */
  hasSubtasks: boolean;
  searchLabel: string;
  projectId?: string;
  selection?: TaskTableSelection;
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  const hiddenFields: ListField[] = projectId ? ['projectIds', 'clientIds'] : [];
  const show = useCallback(
    (changes: Partial<TaskTableView>) => onView({ ...view, page: 1, ...changes }),
    [view, onView],
  );
  const onSearch = useCallback((search: string) => show({ search }), [show]);
  const page = list.data;
  const range = page ? pageRange(page.page, page.pageSize, page.total) : null;

  const screenFields: ScreenFilter[] = [
    {
      key: 'status',
      quick: true,
      label: `${t('taskTable.filterLabel')} ${t('filters.fields.situation')}`,
      active: view.filter !== 'all',
      control: (
        <ListFilter
          label={t('taskTable.filterLabel')}
          value={view.filter}
          options={filters.map((value) => ({ value, label: t(`taskTable.filter.${value}`) }))}
          onChange={(filter) => show({ filter })}
        />
      ),
    },
    ...(hasSubtasks
      ? [
          {
            key: 'subtasks',
            quick: true,
            label: t('taskTable.subtasksLabel'),
            active: view.subtasks !== 'all',
            control: (
              <ListFilter
                label={t('taskTable.subtasksLabel')}
                value={view.subtasks}
                options={(['all', 'main', 'sub'] as const).map((value) => ({
                  value,
                  label: t(`taskTable.subtasks.${value}`),
                }))}
                onChange={(subtasks) => show({ subtasks })}
              />
            ),
          },
        ]
      : []),
    {
      key: 'search',
      quick: true,
      label: searchLabel,
      active: view.search !== '',
      control: <SearchBox label={searchLabel} initial={view.search} onSearch={onSearch} />,
    },
  ];

  return (
    <TaskListFilters
      filters={withoutListFields(readStoredFilters(view.fields || null), hiddenFields)}
      hiddenFields={hiddenFields}
      optionScope={{
        scope: projectId ? { projectIds: projectId } : {},
        tableFilter: view.filter,
        subtasks: hasSubtasks ? view.subtasks : 'all',
        tableSearch: view.search,
      }}
      onChange={(next) => show({ fields: JSON.stringify(next) })}
      onClear={() => show({ filter: 'all', subtasks: 'all', search: '', fields: '' })}
      fields={screenFields}
    >
      <div className="list-toolbar">
        <QuickFilters fields={screenFields} />
        {actions}
        {range && (
          <RangeAndPager
            text={range.total === 0 ? t('taskTable.rangeEmpty') : t('taskTable.range', range)}
            page={page!.page}
            pageCount={pageCount(page!.pageSize, page!.total)}
            onPage={(next) => onView({ ...view, page: next })}
          />
        )}
      </div>
      {list.isError && (
        <p className="error-text" role="alert">
          {t('app.error')}
        </p>
      )}
      {/* Its headings at once, over placeholder rows while the page comes. */}
      {!list.isError && (
        <TaskTable
          selection={selection}
          rows={page?.items}
          columns={columns}
          sort={{ sort: view.sort, direction: view.direction }}
          onSort={(sort) => show(sort)}
        />
      )}
    </TaskListFilters>
  );
}
