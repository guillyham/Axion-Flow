// The task table of Empresa › Tarefas (`GET /tasks/table`) and of a project's Tarefas tab
// (`GET /projects/:id/tasks`): one row per task the person can see, with its recent activity, its
// progress against the estimate, its stage, its people, its main task, its project and client.
// Numbered pages ("1-30 de 58.554 tarefas"); sorting, filtering and paging happen on the server.
import { z } from 'zod';
import { numberedPage, pageNumber, searchInput, sortDirection } from './numbered-pages.js';
import { encodedTaskFilters } from './task-filters.js';

export const TASK_TABLE_PAGE_SIZE = 30;

export const taskTableFilters = ['all', 'open', 'delivered'] as const;
export type TaskTableFilter = (typeof taskTableFilters)[number];

/**
 * Subtarefas: every task, only main tasks, or only subtasks. A subtask is a follow-up of a chain
 * (spec §22): a task with a main task.
 */
export const subtaskFilters = ['all', 'main', 'sub'] as const;
export type SubtaskFilter = (typeof subtaskFilters)[number];

export const taskTableSortKeys = [
  'number',
  'title',
  'mainTask',
  'isUrgent',
  'activity',
  'stage',
  'progress',
  'project',
  'client',
] as const;
export type TaskTableSortKey = (typeof taskTableSortKeys)[number];

/** `GET /tasks/table`: by default every task, the most active first. */
export const taskTableQuery = z.object({
  taskFilters: encodedTaskFilters,
  filter: z.enum(taskTableFilters).default('all'),
  subtasks: z.enum(subtaskFilters).default('all'),
  search: searchInput,
  sort: z.enum(taskTableSortKeys).default('activity'),
  direction: sortDirection.default('desc'),
  page: pageNumber,
  pageSize: z.coerce.number().int().min(1).max(100).default(TASK_TABLE_PAGE_SIZE),
});
/** What a client sends: any of the fields, the rest take their defaults. */
export type TaskTableQuery = Partial<Omit<z.output<typeof taskTableQuery>, 'taskFilters'>> & {
  taskFilters?: string;
};

const personRef = z.object({ id: z.string(), name: z.string() });
const namedRef = z.object({ id: z.string(), name: z.string() });

export const taskTableRow = z.object({
  number: z.number().int(),
  title: z.string(),
  /** The main task of its chain, for a subtask; null for a main task. */
  mainTask: z.object({ number: z.number().int(), title: z.string() }).nullable(),
  isUrgent: z.boolean(),
  /** Seconds worked over the last `ACTIVITY_DAYS` days. */
  activitySeconds: z.number().int(),
  /** Seconds worked on each of those days, the oldest first. */
  activityByDay: z.array(z.number().int()),
  /** All the time worked on the task, for Progresso. */
  workedSeconds: z.number().int(),
  estimateMinutes: z.number().int().nullable(),
  isOngoing: z.boolean(),
  stageName: z.string(),
  isDelivered: z.boolean(),
  assignees: z.array(personRef),
  tags: z.array(z.object({ id: z.string(), name: z.string(), color: z.string().nullable() })),
  project: namedRef.nullable(),
  client: namedRef.nullable(),
});
export type TaskTableRow = z.infer<typeof taskTableRow>;

export const taskTablePage = numberedPage(taskTableRow);
export type TaskTablePage = z.infer<typeof taskTablePage>;
