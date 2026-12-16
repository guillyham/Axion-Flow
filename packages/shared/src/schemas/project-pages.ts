// What the project pages read (Empresa › Projetos): the list of every project the person can see,
// and one project's page with its statistics, tasks and files. Lists here are numbered pages
// ("1-24 de 737 projetos"), not the cursor pages of the other lists, because the screen shows the
// total and lets a person sort by any column.
import { z } from 'zod';
import { idInput, isoDateTime } from './common.js';
import {
  numberedPage,
  pageNumber,
  searchInput,
  sortDirection,
  workTotals,
} from './numbered-pages.js';
import { taskTableRow, taskTableSortKeys } from './task-table.js';
import { encodedTaskFilters } from './task-filters.js';
import { encodedProjectFilters } from './project-filters.js';

/** How many days "Atividade" looks back: today and the six days before, one bar each. */
export const ACTIVITY_DAYS = 7;

export const PROJECT_LIST_PAGE_SIZE = 24;
export const PROJECT_TASKS_PAGE_SIZE = 25;
export const PROJECT_FILES_PAGE_SIZE = 25;

/* ---------- Todos os projetos ---------- */

export const projectListFilters = ['all', 'open', 'closed'] as const;
export type ProjectListFilter = (typeof projectListFilters)[number];

export const projectSortKeys = [
  'name',
  'visibility',
  'activity',
  'isOpen',
  'client',
  'createdAt',
  'startsOn',
  'closedAt',
  'desiredDueOn',
  'daysLate',
  'workedHours',
  'remainingHours',
  'totalHours',
  'hoursProgress',
  'notAssignedTasks',
  'queuedTasks',
  'workingTasks',
  'deliveredTasks',
  'totalTasks',
  'tasksProgress',
] as const;
export type ProjectSortKey = (typeof projectSortKeys)[number];

/** Whether a page of projects comes with each row's totals (`with`, the default) or without. */
export const projectSummaryTotals = ['with', 'without'] as const;

/**
 * `GET /projects/summaries`. By default every project, the most active first. `clientId` keeps
 * one client's projects (the client's page). `totals=without` leaves out each row's totals,
 * which add up every task of the page's projects: the list asks for them only while it shows a
 * total column (docs/reports/2026-12-10-projects-load.md). Filters and sorts by a total still work.
 */
export const projectSummaryQuery = z.object({
  fields: encodedProjectFilters,
  filter: z.enum(projectListFilters).default('all'),
  clientId: idInput.optional(),
  search: searchInput,
  sort: z.enum(projectSortKeys).default('activity'),
  direction: sortDirection.default('desc'),
  page: pageNumber,
  pageSize: z.coerce.number().int().min(1).max(100).default(PROJECT_LIST_PAGE_SIZE),
  totals: z.enum(projectSummaryTotals).default('with'),
});
/** What a client sends: any of the fields, the rest take their defaults. */
export type ProjectSummaryQuery = Partial<Omit<z.output<typeof projectSummaryQuery>, 'fields'>> & {
  fields?: string;
};

/** Seconds worked on each of the last `ACTIVITY_DAYS` days, the oldest first. */
const activityByDay = z.array(z.number().int());

export const projectSummaryResponse = z.object({
  id: z.string(),
  name: z.string(),
  clientId: z.string(),
  clientName: z.string(),
  isVisibleToEveryone: z.boolean(),
  isClosed: z.boolean(),
  createdAt: isoDateTime,
  /** A day (`2026-11-30`), or null. */
  startsOn: z.string().nullable(),
  closedAt: isoDateTime.nullable(),
  desiredDueOn: z.string().nullable(),
  /** Days past the desired delivery of an open project, in the company's calendar; else null. */
  daysLate: z.number().int().nullable(),
  /** Seconds worked over the last `ACTIVITY_DAYS` days, on the tasks the person can see. */
  activitySeconds: z.number().int(),
  activityByDay,
  /** Left out when the page was asked for `totals=without`. */
  totals: workTotals.optional(),
});
export type ProjectSummaryResponse = z.infer<typeof projectSummaryResponse>;

export const projectSummaryPage = numberedPage(projectSummaryResponse);
export type ProjectSummaryPage = z.infer<typeof projectSummaryPage>;

/* ---------- One project ---------- */

const personRef = z.object({ id: z.string(), name: z.string() });

/** One day of the Burnup: tasks in the project by the end of that day, and how many delivered. */
export const burnupPoint = z.object({
  day: z.string(),
  total: z.number().int(),
  delivered: z.number().int(),
});
export type BurnupPoint = z.infer<typeof burnupPoint>;

/**
 * `GET /projects/:id`. Every count is over the tasks the person can see: a task on a board they
 * cannot see is left out, as everywhere else.
 */
export const projectDetailResponse = z.object({
  id: z.string(),
  name: z.string(),
  clientId: z.string(),
  clientName: z.string(),
  isClosed: z.boolean(),
  isVisibleToEveryone: z.boolean(),
  /** The people and teams chosen to see it while it is not visible to everyone, sorted by id. */
  viewerUserIds: z.array(z.string()),
  viewerTeamIds: z.array(z.string()),
  /** Sanitized HTML, or null. */
  description: z.string().nullable(),
  startsOn: z.string().nullable(),
  desiredDueOn: z.string().nullable(),
  closedAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  taskCount: z.number().int(),
  deliveredTaskCount: z.number().int(),
  /** The tasks' estimates added up; tasks without one add nothing. */
  estimateMinutes: z.number().int(),
  workedSeconds: z.number().int(),
  /** "Envolvidos": everyone assigned to a task of the project, by name. */
  people: z.array(personRef),
  burnup: z.array(burnupPoint),
});
export type ProjectDetailResponse = z.infer<typeof projectDetailResponse>;

/* ---------- The project's tasks ---------- */

export const projectTaskFilters = ['open', 'delivered', 'all'] as const;
export type ProjectTaskFilter = (typeof projectTaskFilters)[number];

/** The project's tasks sort as Empresa › Tarefas does. */
export const projectTaskSortKeys = taskTableSortKeys;
export type ProjectTaskSortKey = (typeof projectTaskSortKeys)[number];

/** `GET /projects/:id/tasks`. By default the open tasks, the newest first. */
export const projectTaskQuery = z.object({
  taskFilters: encodedTaskFilters,
  filter: z.enum(projectTaskFilters).default('open'),
  search: searchInput,
  sort: z.enum(projectTaskSortKeys).default('number'),
  direction: sortDirection.default('desc'),
  page: pageNumber,
  pageSize: z.coerce.number().int().min(1).max(100).default(PROJECT_TASKS_PAGE_SIZE),
});
export type ProjectTaskQuery = Partial<Omit<z.output<typeof projectTaskQuery>, 'taskFilters'>> & {
  taskFilters?: string;
};

/** Omitted numbers exports all matching rows; selection can span table pages. */
export const projectTaskExportBody = projectTaskQuery.omit({ page: true, pageSize: true }).extend({
  numbers: z
    .array(z.number().int().positive())
    .min(1)
    .max(5000)
    .refine((values) => new Set(values).size === values.length, 'Each task at most once')
    .optional(),
});
export type ProjectTaskExportBody = z.input<typeof projectTaskExportBody>;

/** A row of the project's Tarefas: the same row as Empresa › Tarefas. */
export const projectTaskResponse = taskTableRow;
export type ProjectTaskResponse = z.infer<typeof projectTaskResponse>;

export const projectTaskPage = numberedPage(projectTaskResponse);
export type ProjectTaskPage = z.infer<typeof projectTaskPage>;

/* ---------- The project's files ---------- */

/** What `extensions` calls the files whose name has no extension; no extension holds a `_`. */
export const NO_FILE_EXTENSION = 'no_extension';
/** More types than a project has; the list travels in the URL (`extensions=sql,png`). */
const FILE_EXTENSIONS_MAX = 100;

/** The file types to keep, `sql,png` (any case, no dot); left out keeps every type. */
const fileExtensionsInput = z
  .string()
  .transform((text) => [
    ...new Set(
      text
        .split(',')
        .map((value) => value.trim().toLowerCase())
        .filter((value) => value !== ''),
    ),
  ])
  .pipe(
    z
      .array(z.union([z.literal(NO_FILE_EXTENSION), z.string().regex(/^[a-z0-9]{1,10}$/)]))
      .min(1)
      .max(FILE_EXTENSIONS_MAX),
  )
  .optional();

/** `GET /projects/:id/attachments`: newest first. */
export const projectFileQuery = z.object({
  search: searchInput,
  extensions: fileExtensionsInput,
  page: pageNumber,
  pageSize: z.coerce.number().int().min(1).max(100).default(PROJECT_FILES_PAGE_SIZE),
});
export type ProjectFileQuery = Partial<Omit<z.output<typeof projectFileQuery>, 'extensions'>> & {
  extensions?: string;
};

export const projectFileResponse = z.object({
  id: z.string(),
  fileName: z.string(),
  sizeBytes: z.number().int(),
  uploadedBy: personRef,
  task: z.object({ number: z.number().int(), title: z.string() }),
  createdAt: isoDateTime,
});
export type ProjectFileResponse = z.infer<typeof projectFileResponse>;

/** One file type among the files that match the search: `sql`, or `no_extension`. */
export const projectFileExtension = z.object({
  extension: z.string(),
  count: z.number().int(),
});
export type ProjectFileExtension = z.infer<typeof projectFileExtension>;

export const projectFilePage = numberedPage(projectFileResponse).extend({
  /**
   * Every type among the files that match the search, the most common first. `extensions` in the
   * query changes `items` and `total`, never this, so the types left out can still be chosen.
   */
  extensions: z.array(projectFileExtension),
});
export type ProjectFilePage = z.infer<typeof projectFilePage>;

/*
 * Anexos › Baixar: the files as one .zip. The archive is streamed, but the browser keeps it whole
 * before saving it, and it must open everywhere without ZIP64: hence a sane limit on files and
 * bytes (before compression), past which the answer is 413 `zip_too_large`.
 */
export const PROJECT_FILES_ZIP_MAX_FILES = 1000;
export const PROJECT_FILES_ZIP_MAX_BYTES = 1024 * 1024 * 1024;
/** The most picked files one request names: they travel in the URL (`ids=a,b,…`). */
export const PROJECT_FILES_ZIP_IDS_MAX = 200;

/**
 * `GET /projects/:id/attachments/zip`: without `ids`, every file that matches `search` and
 * `extensions` (not only a page); with `ids`, those files (still only the ones that match and the person sees).
 */
export const projectFileZipQuery = z.object({
  search: searchInput,
  extensions: fileExtensionsInput,
  ids: z
    .string()
    .transform((text) => text.split(',').filter((value) => value !== ''))
    .pipe(z.array(idInput).min(1).max(PROJECT_FILES_ZIP_IDS_MAX))
    .optional(),
});
export type ProjectFileZipQuery = z.input<typeof projectFileZipQuery>;
