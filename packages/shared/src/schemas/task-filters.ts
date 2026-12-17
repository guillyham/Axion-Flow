// The filters a task list (`GET /tasks`) and a board's counts (`GET /boards/:id/task-counts`) take.
// They are the board's own filters (its filter sidebar and "Só as minhas"), run on the server for
// the columns a board does not load in full: a done column (Entregue, Abortada) loads a page at a
// time, so filtering what was downloaded would miss tasks. The same rules as the browser's
// (apps/web/src/board/filters.ts): a list keeps the tasks with any of the values picked, a date
// range keeps the tasks in it, and different filters all have to match.
import { z } from 'zod';
import { idInput, isoDateTime } from './common.js';

/** The most values one list filter takes (`assigneeIds=a,b,…`). */
export const TASK_FILTER_VALUES_MAX = 100;

/** `a,b,c` → the ids, each checked. */
const idListInput = z
  .string()
  .transform((text) => text.split(',').filter((value) => value !== ''))
  .pipe(z.array(idInput).min(1).max(TASK_FILTER_VALUES_MAX));

/** A date filter, read: no date at all, or from (inclusive) until (exclusive), either side open. */
export type DateRange = { none: true } | { none: false; from: Date | null; until: Date | null };

const NO_DATE = 'none';
const RANGE_SEPARATOR = '..';

/**
 * A date filter as the query sends it: `none` (no date), or `<from>..<until>` with ISO times, one
 * side left empty for an open end: `..2026-11-28T03:00:00.000Z` is everything before that.
 */
export const dateRangeInput = z.string().transform((text, context): DateRange => {
  if (text === NO_DATE) return { none: true };
  const parts = text.split(RANGE_SEPARATOR);
  const [from = '', until = ''] = parts;
  const valid = (side: string) => side === '' || isoDateTime.safeParse(side).success;
  if (parts.length !== 2 || (from === '' && until === '') || !valid(from) || !valid(until)) {
    context.addIssue({ code: 'custom', message: 'Expected "none" or "<from>..<until>"' });
    return z.NEVER;
  }
  return {
    none: false,
    from: from === '' ? null : new Date(from),
    until: until === '' ? null : new Date(until),
  };
});

/** Writes a date filter the way `dateRangeInput` reads it. */
export function dateRangeParam(range: DateRange): string {
  if (range.none) return NO_DATE;
  const side = (date: Date | null) => (date === null ? '' : date.toISOString());
  return `${side(range.from)}${RANGE_SEPARATOR}${side(range.until)}`;
}

/** The longest search a column's "Buscar em" box sends. */
export const TASK_SEARCH_MAX = 200;

/**
 * A search ("Buscar em <coluna>"), read as its words: each has to appear in the task's number,
 * title, description or comments. A leading `#` is dropped, so `#58878` finds task 58878 as `58878` does.
 */
const searchInput = z
  .string()
  .max(TASK_SEARCH_MAX)
  .transform((text) =>
    text
      .split(/\s+/)
      .map((word) => word.replace(/^#/, ''))
      .filter((word) => word !== ''),
  );

/** Open stages are every stage but the done ones; done stages are Entregue, Abortada and the like. */
export const stageKinds = ['open', 'done'] as const;
export type StageKind = (typeof stageKinds)[number];

export const taskFilterQuery = z.object({
  boardIds: idListInput.optional(),
  stageIds: idListInput.optional(),
  followerIds: idListInput.optional(),
  /** Only the tasks in open stages, or only those in done stages. */
  stageKind: z.enum(stageKinds).optional(),
  /**
   * The tasks that entered a done stage on this day (`YYYY-MM-DD`, the company's time zone). With
   * `stageKind`, a task of either kind is kept: `stageKind=open&deliveredOn=…` is Ajustar horas
   * with "Mostrar as feitas no dia atual" on, the open tasks plus those delivered that day.
   */
  deliveredOn: z.iso.date().optional(),
  /** Only the tasks this person is assigned to ("Só as minhas", Eu). */
  assignedTo: idInput.optional(),
  createdBy: idInput.optional(),
  /** Only the tasks this person follows (Eu › Que sigo). */
  followedBy: idInput.optional(),
  /** Only the tasks assigned to any of these people. */
  assigneeIds: idListInput.optional(),
  /** Only the tasks created by any of these people. */
  creatorIds: idListInput.optional(),
  projectIds: idListInput.optional(),
  /** Only the tasks whose project belongs to any of these clients. */
  clientIds: idListInput.optional(),
  typeIds: idListInput.optional(),
  /** Only the tasks that carry any of these tags. */
  tagIds: idListInput.optional(),
  /** `true`: only the urgent tasks (the board's ⚠ Urgentes); `false`: only the others. */
  urgent: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  /** Desired due date. */
  due: dateRangeInput.optional(),
  /** Desired start date. */
  start: dateRangeInput.optional(),
  created: dateRangeInput.optional(),
  updated: dateRangeInput.optional(),
  /** Words that must all be in the number or the title; case and accents do not count. */
  search: searchInput.optional(),
});
/** As the query sends it: every value a string. */
export type TaskFilterParams = z.input<typeof taskFilterQuery>;
/** As the server reads it. */
export type TaskFilters = z.output<typeof taskFilterQuery>;

/** Numbered task tables carry the same filter parameters as one encoded query value. */
export const encodedTaskFilters = z
  .string()
  .max(30_000)
  .default('')
  .transform((text, context): TaskFilters => {
    if (text === '') return {};
    try {
      const result = taskFilterQuery.safeParse(JSON.parse(text));
      if (result.success) return result.data;
    } catch {
      /* Invalid JSON is reported as a query validation error below. */
    }
    context.addIssue({ code: 'custom', message: 'Invalid task filters' });
    return z.NEVER;
  });

/** `GET /boards/:id/task-counts`: how many tasks each column holds, with the filters applied. */
export const boardTaskCountsResponse = z.object({
  /** One entry per stage that has any matching task; a stage left out has none. */
  stages: z.array(z.object({ stageId: z.string(), count: z.number().int() })),
});
export type BoardTaskCountsResponse = z.infer<typeof boardTaskCountsResponse>;
