// Relatórios › Personalizados (docs/reports.md, "Relatórios personalizados"): SQL a person saved to
// run on the report_* views as the read-only reporting role, and the log of every run. The log
// keeps who ran what, when, how many rows and how long it took, never the rows themselves.
import { customReportRunOutcomes } from '@rr/shared';
import { boolean, index, integer as int, pgEnum, pgTable } from 'drizzle-orm/pg-core';
import { at, ciText, ciVarchar as varchar, id, timestamps, ulid } from './columns.js';
import { companyId, users } from './org.js';

export const customReports = pgTable(
  'custom_reports',
  {
    id: id(),
    companyId: companyId(),
    name: varchar('name', { length: 120 }).notNull(),
    description: varchar('description', { length: 1000 }).notNull().default(''),
    /** The SQL exactly as the person wrote or uploaded it: one SELECT, run as the report reader. */
    sqlText: ciText('sql_text').notNull(),
    createdBy: ulid('created_by')
      .notNull()
      .references(() => users.id),
    updatedBy: ulid('updated_by')
      .notNull()
      .references(() => users.id),
    ...timestamps(),
  },
  (table) => [
    index('custom_reports_company_name_idx').on(table.companyId, table.name),
    index('custom_reports_created_by_idx').on(table.createdBy),
    index('custom_reports_updated_by_idx').on(table.updatedBy),
  ],
);

/** How a run ended: the rows came back, PostgreSQL refused the SQL, or the time limit stopped it. */
export const customReportRunOutcomeEnum = pgEnum(
  'custom_report_runs_outcome',
  customReportRunOutcomes,
);

export const customReportRuns = pgTable(
  'custom_report_runs',
  {
    id: id(),
    companyId: companyId(),
    /** Null for a Testar of SQL not saved yet, and once the report is deleted. */
    reportId: ulid('report_id').references(() => customReports.id, { onDelete: 'set null' }),
    /** The report's name when it ran, so the log still reads after a rename or a delete. */
    reportName: varchar('report_name', { length: 120 }),
    /** The SQL that ran, as it was then: a saved report can change afterwards. */
    sqlText: ciText('sql_text').notNull(),
    isTest: boolean('is_test').notNull(),
    ranBy: ulid('ran_by')
      .notNull()
      .references(() => users.id),
    ranAt: at('ran_at').notNull(),
    outcome: customReportRunOutcomeEnum('outcome').notNull(),
    /** Rows returned, up to the cap; zero when the run failed. */
    rowCount: int('row_count').notNull(),
    /** The result had more rows than the cap, and only the first ones were returned. */
    isTruncated: boolean('is_truncated').notNull(),
    durationMilliseconds: int('duration_milliseconds').notNull(),
  },
  (table) => [
    index('custom_report_runs_company_ran_idx').on(table.companyId, table.ranAt),
    index('custom_report_runs_report_id_idx').on(table.reportId),
    index('custom_report_runs_ran_by_idx').on(table.ranBy),
  ],
);
