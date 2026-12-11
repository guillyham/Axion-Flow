// The pages of the on-screen timesheet: 50 lines each, whether a line is a time entry
// (timesheet-data.ts) or a task (task-groups.ts).
import { sql, type SQL } from 'drizzle-orm';

export const PAGE_SIZE = 50;

/** The requested page, or the last one when it is past the end (as firstLineOfPage does in SQL). */
export const boundedPage = (page: number, count: number) =>
  Math.min(page, Math.max(1, Math.ceil(count / PAGE_SIZE)));

/** How many lines come before the requested page, or before the last one when it is past the end. */
export function firstLineOfPage(requestedPage: number, totalLines: SQL | SQL.Aliased): SQL<string> {
  const requestedFirstLine = (requestedPage - 1) * PAGE_SIZE;
  const lastPageFirstLine = sql`(ceil(${totalLines}::numeric / ${PAGE_SIZE}) - 1) * ${PAGE_SIZE}`;
  return sql<string>`least(${requestedFirstLine}, greatest(0, ${lastPageFirstLine}))`;
}
