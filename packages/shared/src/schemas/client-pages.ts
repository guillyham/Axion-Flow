// What Empresa › Clientes reads: Todos os clientes (`GET /clients/summaries`), every client the
// person can see with its projects and the totals of their tasks, and one client's header
// (`GET /clients/:id`). A client is a folder of projects; its page is Todos os projetos kept to
// that client. Totals count only the tasks the person can see, so they never show hidden work.
import { z } from 'zod';
import { isoDateTime } from './common.js';
import {
  numberedPage,
  pageNumber,
  searchInput,
  sortDirection,
  workTotals,
} from './numbered-pages.js';

export const CLIENT_LIST_PAGE_SIZE = 25;

export const clientListFilters = ['all', 'active', 'inactive'] as const;
export type ClientListFilter = (typeof clientListFilters)[number];

export const clientSortKeys = [
  'code',
  'name',
  'activity',
  'isActive',
  'projectCount',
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
export type ClientSortKey = (typeof clientSortKeys)[number];

/** `GET /clients/summaries`. By default every client, the most active first. */
export const clientSummaryQuery = z.object({
  filter: z.enum(clientListFilters).default('all'),
  search: searchInput,
  sort: z.enum(clientSortKeys).default('activity'),
  direction: sortDirection.default('desc'),
  page: pageNumber,
  pageSize: z.coerce.number().int().min(1).max(100).default(CLIENT_LIST_PAGE_SIZE),
});
export type ClientSummaryQuery = Partial<z.output<typeof clientSummaryQuery>>;

export const clientSummaryResponse = z.object({
  id: z.string(),
  name: z.string(),
  /** Runrun.it's "Código"; null when the client has none ("Sem código"). */
  code: z.string().nullable(),
  isActive: z.boolean(),
  projectCount: z.number().int(),
  activitySeconds: z.number().int(),
  activityByDay: z.array(z.number().int()),
  totals: workTotals,
});
export type ClientSummaryResponse = z.infer<typeof clientSummaryResponse>;

export const clientSummaryPage = numberedPage(clientSummaryResponse);
export type ClientSummaryPage = z.infer<typeof clientSummaryPage>;

/** `GET /clients/:id`: the client's page header. */
export const clientDetailResponse = z.object({
  id: z.string(),
  name: z.string(),
  code: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: isoDateTime,
});
export type ClientDetailResponse = z.infer<typeof clientDetailResponse>;
