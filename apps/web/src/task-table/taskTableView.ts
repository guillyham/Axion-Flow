// The view of a task table: its filter, Subtarefas, Buscar, sort and page. Empresa › Tarefas keeps
// it in the address (`/tarefas?filter=open&page=2`, listView.ts), by default every
// task, the most active first. A project's Tarefas keeps it in the tab, the open tasks first.
import {
  subtaskFilters,
  taskTableFilters,
  taskTableSortKeys,
  type SubtaskFilter,
  type TaskTableFilter,
  type TaskTableSortKey,
} from '@rr/shared';
import { searchOfView, viewFromSearch, type ListViewSpec } from '../lists/listView.js';
import type { SortDirection } from '../lists/SortableHeader.js';

export type TaskTableView = {
  fields: string;
  filter: TaskTableFilter;
  subtasks: SubtaskFilter;
  search: string;
  sort: TaskTableSortKey;
  direction: SortDirection;
  page: number;
};

export const DEFAULT_TASKS_VIEW: TaskTableView = {
  fields: '',
  filter: 'all',
  subtasks: 'all',
  search: '',
  sort: 'activity',
  direction: 'desc',
  page: 1,
};

/** A project's Tarefas opens on its open tasks, the newest first. */
export const FIRST_PROJECT_TASKS_VIEW: TaskTableView = {
  ...DEFAULT_TASKS_VIEW,
  filter: 'open',
  sort: 'number',
};

const TASKS_VIEW: ListViewSpec<TaskTableView> = {
  defaults: DEFAULT_TASKS_VIEW,
  choices: {
    filter: taskTableFilters,
    subtasks: subtaskFilters,
    sort: taskTableSortKeys,
    direction: ['asc', 'desc'],
  },
};

export function tasksViewFrom(search: Record<string, unknown>): TaskTableView {
  return viewFromSearch(TASKS_VIEW, search);
}

export function tasksViewSearch(view: TaskTableView): Partial<TaskTableView> {
  return searchOfView(TASKS_VIEW, view);
}
