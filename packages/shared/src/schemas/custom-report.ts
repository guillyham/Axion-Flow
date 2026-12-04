// Relatórios › Personalizados (docs/reports.md): a person's own SQL, saved by name and run on the
// report_* views as the read-only reporting role. We ship the runner, not the report content.
import { z } from 'zod';
import { multilineTextInput, textInput } from '../text.js';

export const CUSTOM_REPORT_NAME_MAX = 120;
export const CUSTOM_REPORT_DESCRIPTION_MAX = 1000;
/** Generous for a hand-written report, small enough that one request stays cheap. */
export const CUSTOM_REPORT_SQL_MAX = 100_000;
/** The most rows a run shows on screen or puts in a download; the rest are cut off. */
export const CUSTOM_REPORT_ROW_LIMIT = 10_000;
/** Testar shows only the first rows: enough to see the columns and the shape of the result. */
export const CUSTOM_REPORT_TEST_ROW_LIMIT = 100;
/** How long PostgreSQL may work on one run before it is stopped (`statement_timeout`). */
export const CUSTOM_REPORT_TIMEOUT_SECONDS = 30;
/** The longest value one filter takes: a date, a number, a name or a LIKE pattern. */
export const CUSTOM_REPORT_FILTER_VALUE_MAX = 1000;
/** A choice filter lists a column's values up to this many; past it, the value is typed. */
export const CUSTOM_REPORT_FILTER_OPTIONS_MAX = 200;

/** Why this server cannot run custom reports (`custom_reports_unavailable`), or `ready`. */
export const customReportAvailabilities = [
  'ready',
  'not_configured',
  'several_companies',
  'reader_too_powerful',
  'connection_failed',
] as const;
export type CustomReportAvailability = (typeof customReportAvailabilities)[number];

export const customReportRunOutcomes = ['succeeded', 'failed', 'timed_out'] as const;
export type CustomReportRunOutcome = (typeof customReportRunOutcomes)[number];

/**
 * The SQL as written. Kept exactly as it came (no trimming or cleaning): what the person saved is
 * what runs, comments and line breaks included.
 */
export const customReportSql = z
  .string()
  .max(CUSTOM_REPORT_SQL_MAX)
  .refine((value) => value.trim().length > 0, 'must not be empty')
  // PostgreSQL text cannot hold a NUL character; a file with one is not SQL anyway.
  .refine((value) => !value.includes('\u0000'), 'must not contain NUL characters');

export const createCustomReportBody = z.strictObject({
  name: textInput({ max: CUSTOM_REPORT_NAME_MAX }),
  description: multilineTextInput({ max: CUSTOM_REPORT_DESCRIPTION_MAX, min: 0 }).default(''),
  sql: customReportSql,
});
export type CreateCustomReportBody = z.input<typeof createCustomReportBody>;

export const updateCustomReportBody = z
  .strictObject({
    name: textInput({ max: CUSTOM_REPORT_NAME_MAX }),
    description: multilineTextInput({ max: CUSTOM_REPORT_DESCRIPTION_MAX, min: 0 }),
    sql: customReportSql,
  })
  .partial();
export type UpdateCustomReportBody = z.input<typeof updateCustomReportBody>;

export const testCustomReportBody = z.strictObject({ sql: customReportSql });

/**
 * What a person chose in one filter of the filter screen: a range's ends, a choice, several
 * choices or a text. An empty value (null, '' or []) drops that filter's condition from the WHERE.
 */
export const customReportFilterValue = z.union([
  z.strictObject({
    from: z.string().max(CUSTOM_REPORT_FILTER_VALUE_MAX).nullable(),
    to: z.string().max(CUSTOM_REPORT_FILTER_VALUE_MAX).nullable(),
  }),
  z.array(z.string().max(CUSTOM_REPORT_FILTER_VALUE_MAX)).max(CUSTOM_REPORT_FILTER_OPTIONS_MAX),
  z.string().max(CUSTOM_REPORT_FILTER_VALUE_MAX),
  z.null(),
]);
export type CustomReportFilterValue = z.infer<typeof customReportFilterValue>;

/** The filter screen's values, by filter id; a filter left out keeps the script's own value. */
export const customReportFilterValues = z.record(z.string().max(40), customReportFilterValue);
export type CustomReportFilterValues = z.infer<typeof customReportFilterValues>;

/** Executar's values; a run without a body keeps every filter's default. */
export const customReportRunBody = z
  .strictObject({ filters: customReportFilterValues.default({}) })
  .nullish();
export type CustomReportRunBody = z.input<typeof customReportRunBody>;

export const customReportExportBody = z.strictObject({
  format: z.enum(['xlsx', 'csv']),
  filters: customReportFilterValues.default({}),
});
export type CustomReportExportFormat = z.infer<typeof customReportExportBody>['format'];

const person = z.object({ id: z.string(), name: z.string() });

export const customReportSummary = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  createdBy: person,
  updatedBy: person,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type CustomReportSummary = z.infer<typeof customReportSummary>;

export const customReportResponse = customReportSummary.extend({ sql: z.string() });
export type CustomReportResponse = z.infer<typeof customReportResponse>;

export const customReportListResponse = z.object({
  availability: z.enum(customReportAvailabilities),
  items: z.array(customReportSummary),
});
export type CustomReportList = z.infer<typeof customReportListResponse>;

/**
 * How a column's values read: `number` (right-aligned, a number cell in Excel), `boolean`, `date`
 * (`YYYY-MM-DD`), `timestamp` (`YYYY-MM-DD HH:MM:SS`, as the views give local times) or `text`,
 * which is PostgreSQL's own text for anything else (json, arrays, intervals…).
 */
export const customReportColumnKinds = ['number', 'boolean', 'date', 'timestamp', 'text'] as const;
export type CustomReportColumnKind = (typeof customReportColumnKinds)[number];

/** A cell: big integers and decimals stay text, so no digit is lost on the way. */
export const customReportCell = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type CustomReportCell = z.infer<typeof customReportCell>;

export const customReportResult = z.object({
  columns: z.array(z.object({ name: z.string(), kind: z.enum(customReportColumnKinds) })),
  rows: z.array(z.array(customReportCell)),
  /** Rows returned, at most `rowLimit`. */
  rowCount: z.number().int(),
  rowLimit: z.number().int(),
  /** There were more rows than `rowLimit`: only the first ones came back. */
  isTruncated: z.boolean(),
  durationMilliseconds: z.number().int(),
});
export type CustomReportResult = z.infer<typeof customReportResult>;

/** A view the reporting role can read, with its columns: the in-app data dictionary. */
export const customReportViewsResponse = z.object({
  views: z.array(
    z.object({
      name: z.string(),
      columns: z.array(z.object({ name: z.string(), type: z.string() })),
    }),
  ),
});
export type CustomReportViews = z.infer<typeof customReportViewsResponse>;

/** What `report_query_failed` carries: the database's own message, for the person who ran it. */
export type ReportQueryFailedDetails = {
  message: string;
  sqlState: string;
  /** The character (from 1) of the SQL the message points at, when PostgreSQL gives one. */
  position?: number;
};

/**
 * A filter of the filter screen, made from one or two conditions of the SQL's WHERE that compare a
 * column with values written in the SQL (docs/reports.md, "Filtros"). `defaultValue` is what the
 * SQL says; `column` is the column's name, which the screen turns into a label.
 *
 * - `range`: `col BETWEEN a AND b`, or `col >= a` and/or `col <= b`. `valueType` says which input
 *   fits: `date` (`YYYY-MM-DD`), `datetime`, `number` or `text`.
 * - `choice`: `col = value`. `multiple`: `col IN (a, b…)`. `options` are the column's values when
 *   they can be listed (its view is known and it has at most CUSTOM_REPORT_FILTER_OPTIONS_MAX),
 *   otherwise null and the value is typed.
 * - `text`: `col LIKE pattern` or `col ILIKE pattern`; `%` and `_` keep their LIKE meaning.
 */
const filterBase = { id: z.string(), column: z.string() };
export const customReportFilterValueTypes = ['date', 'datetime', 'number', 'text'] as const;
export type CustomReportFilterValueType = (typeof customReportFilterValueTypes)[number];
const filterOptions = z.array(z.string()).nullable();

export const customReportFilter = z.discriminatedUnion('kind', [
  z.object({
    ...filterBase,
    kind: z.literal('range'),
    valueType: z.enum(customReportFilterValueTypes),
    defaultValue: z.object({ from: z.string().nullable(), to: z.string().nullable() }),
  }),
  z.object({
    ...filterBase,
    kind: z.literal('choice'),
    defaultValue: z.string(),
    options: filterOptions,
  }),
  z.object({
    ...filterBase,
    kind: z.literal('multiple'),
    defaultValue: z.array(z.string()),
    options: filterOptions,
  }),
  z.object({
    ...filterBase,
    kind: z.literal('text'),
    operator: z.enum(['like', 'ilike']),
    defaultValue: z.string(),
  }),
]);
export type CustomReportFilter = z.infer<typeof customReportFilter>;

/**
 * The filter screen of a saved report: its filters, and the WHERE conditions that stay as written
 * ("Condições fixas do script"), as SQL text, so nothing the script does is hidden.
 */
export const customReportFiltersResponse = z.object({
  filters: z.array(customReportFilter),
  fixedConditions: z.array(z.string()),
});
export type CustomReportFilters = z.infer<typeof customReportFiltersResponse>;

/** Why `custom_report_sql_refused`: the SQL is not one plain SELECT the filters can work with. */
export const customReportSqlRefusals = ['not_one_select', 'writes_data', 'has_parameters'] as const;
export type CustomReportSqlRefusal = (typeof customReportSqlRefusals)[number];
