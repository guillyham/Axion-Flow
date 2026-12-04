// The project page's Tarefas: Empresa › Tarefas' table kept to the project (GET /projects/:id/tasks),
// opening on the open tasks, the newest first. The view stays in the tab while the page is open.
import { PROJECT_TASKS_PAGE_SIZE } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { readStoredFilters, withoutListFields } from '../board/filters.js';
import { useTranslation } from 'react-i18next';
import { projectTasksQuery } from '../queries.js';
import type { TaskTableColumn } from '../task-table/TaskTable.js';
import { TaskTableList } from '../task-table/TaskTableList.js';
import { FIRST_PROJECT_TASKS_VIEW, type TaskTableView } from '../task-table/taskTableView.js';
import { TaskExportActions } from './TaskExportActions.js';

const COLUMNS: readonly TaskTableColumn[] = [
  'number',
  'title',
  'activity',
  'stage',
  'assignees',
  'progress',
  'tags',
];

export function ProjectTasks({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const [view, setView] = useState<TaskTableView>(FIRST_PROJECT_TASKS_VIEW);
  const selectionKey = JSON.stringify({
    projectId,
    filter: view.filter,
    search: view.search,
    fields: view.fields,
  });
  const [picked, setPicked] = useState<{ key: string; numbers: Set<number> }>({
    key: '',
    numbers: new Set(),
  });
  const selected = picked.key === selectionKey ? picked.numbers : new Set<number>();
  const select = (numbers: number[], checked: boolean) => {
    const next = new Set(selected);
    for (const number of numbers) {
      if (checked) next.add(number);
      else next.delete(number);
    }
    setPicked({ key: selectionKey, numbers: next });
  };
  // The tab has no Subtarefas control: its view's `subtasks` stays "all", which the API ignores.
  const list = useQuery(
    projectTasksQuery(projectId, {
      ...view,
      fields: JSON.stringify(
        withoutListFields(readStoredFilters(view.fields || null), ['projectIds', 'clientIds']),
      ),
      pageSize: PROJECT_TASKS_PAGE_SIZE,
    }),
  );

  return (
    <div className="project-list">
      <TaskTableList
        projectId={projectId}
        selection={{
          numbers: selected,
          toggle: (number) => select([number], !selected.has(number)),
          page: select,
        }}
        actions={
          <TaskExportActions
            projectId={projectId}
            view={view}
            selected={selected}
            total={list.data?.total ?? 0}
            onClear={() => setPicked({ key: selectionKey, numbers: new Set() })}
          />
        }
        view={view}
        onView={setView}
        list={list}
        columns={COLUMNS}
        filters={['open', 'delivered', 'all']}
        hasSubtasks={false}
        searchLabel={t('projects.tasks.searchLabel')}
      />
    </div>
  );
}
