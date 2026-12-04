// The pieces the numbered lists of Empresa (Projetos, Clientes, Tarefas) share: a page number, a
// Buscar text, a sort direction, and a page of rows with the total across all pages.
import { z } from 'zod';

export const sortDirection = z.enum(['asc', 'desc']);
export const searchInput = z.string().trim().max(200).optional();
export const pageNumber = z.coerce.number().int().min(1).default(1);

/** The page's rows, with the total of rows across all pages. */
export function numberedPage<Row extends z.ZodType>(row: Row) {
  return z.object({
    items: z.array(row),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  });
}

/**
 * What a project or a client adds up over the tasks the person can see (Runrun.it's columns of
 * the project and client lists). A task in a stage that counts time is "in progress"; any other
 * open task with someone assigned is "in a queue".
 */
export const workTotals = z.object({
  taskCount: z.number().int(),
  deliveredTaskCount: z.number().int(),
  notAssignedTaskCount: z.number().int(),
  queuedTaskCount: z.number().int(),
  workingTaskCount: z.number().int(),
  /** The tasks' estimates added up; tasks without one add nothing. */
  estimateMinutes: z.number().int(),
  /** How many tasks have an estimate: without any, the hours have no share to show. */
  estimatedTaskCount: z.number().int(),
  workedSeconds: z.number().int(),
  /** What is left of the open tasks' estimates; a task over its estimate adds nothing. */
  remainingSeconds: z.number().int(),
});
export type WorkTotals = z.infer<typeof workTotals>;
