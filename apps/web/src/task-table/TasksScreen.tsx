// Empresa › Tarefas: every task the person can see (GET /tasks/table), 30 a page, in the Fluxo
// list style. The server sorts, filters and pages, so the company's tens
// of thousands of tasks never come to the browser. The view lives in the address.
// "Abrir em janela" beside a title opens the task window over the list (`?task=<number>`,
// taskOpening.ts); closing it leaves the list as it was, page and scroll included.
import { TASK_TABLE_PAGE_SIZE } from '@rr/shared';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { AppShell } from '../components/AppShell.js';
import { meQuery, taskTableQuery } from '../queries.js';
import { TaskWindow } from '../task/TaskWindow.js';
import { TaskWindowOpenerContext } from '../task/taskOpening.js';
import type { TaskTableColumn } from './TaskTable.js';
import { TaskTableList } from './TaskTableList.js';
import { tasksViewFrom, tasksViewSearch, type TaskTableView } from './taskTableView.js';

const COLUMNS: readonly TaskTableColumn[] = [
  'number',
  'title',
  'mainTaskNumber',
  'mainTask',
  'isUrgent',
  'activity',
  'stage',
  'assignees',
  'progress',
  'project',
  'client',
];

export function TasksScreen() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const search = useSearch({ from: '/authed/tarefas' });
  const view = tasksViewFrom(search);
  const navigate = useNavigate();
  const list = useQuery(taskTableQuery({ ...view, pageSize: TASK_TABLE_PAGE_SIZE }));
  const onView = useCallback(
    (next: TaskTableView) =>
      void navigate({ to: '/tarefas', search: tasksViewSearch(next), replace: true }),
    [navigate],
  );
  const showWindow = useCallback(
    (number: number | undefined) =>
      void navigate({
        to: '/tarefas',
        search: { ...tasksViewSearch(tasksViewFrom(search)), task: number },
        resetScroll: false,
      }),
    // The router keeps `search` the same object until the address changes.
    [navigate, search],
  );

  return (
    <TaskWindowOpenerContext.Provider value={showWindow}>
      <AppShell me={me}>
        <main className="page projects-page">
          <div className="projects-page__header">
            <h1 className="page-title projects-page__title">{t('taskTable.title')}</h1>
          </div>
          <TaskTableList
            view={view}
            onView={onView}
            list={list}
            columns={COLUMNS}
            filters={['all', 'open', 'delivered']}
            hasSubtasks
            searchLabel={t('taskTable.searchLabel')}
          />
        </main>
        {search.task !== undefined && (
          <TaskWindow
            key={search.task}
            number={search.task}
            viewName={t('taskTable.title')}
            onClose={() => showWindow(undefined)}
          />
        )}
      </AppShell>
    </TaskWindowOpenerContext.Provider>
  );
}
