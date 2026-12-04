// Project filters use the table's values and units, before rows are counted or paged.
import { projects } from '@rr/db';
import { localDate, type ProjectDateRange, type ProjectFieldFilters } from '@rr/shared';
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { isTotalSortKey, totalSortColumn, type TotalsTable } from '../company-lists/work-totals.js';
import { addDays } from '../charts/calendar-days.js';

/** A day boundary in the company zone, including zones whose clocks skipped midnight. */
function dayStart(day: string, timeZone: string): Date {
  const midnight = Date.parse(`${day}T00:00:00Z`);
  let before = midnight - 36 * 3_600_000;
  let after = midnight + 36 * 3_600_000;
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (localDate(new Date(middle), timeZone) < day) before = middle;
    else after = middle;
  }
  return new Date(after);
}

function dateCondition(
  column: AnyPgColumn,
  range: ProjectDateRange,
  timestamp: boolean,
  timeZone: string,
) {
  if (range.empty === true) return isNull(column);
  const from = range.from;
  const to = range.to;
  let upper: SQL | undefined;
  if (to !== undefined) {
    upper = timestamp ? lt(column, dayStart(addDays(to, 1), timeZone)) : lte(column, to);
  }
  return and(
    range.empty === false ? isNotNull(column) : undefined,
    from === undefined ? undefined : gte(column, timestamp ? dayStart(from, timeZone) : from),
    upper,
  );
}

export function projectFilterConditions(
  fields: ProjectFieldFilters,
  activitySeconds: SQL,
  totals: TotalsTable,
  daysLate: SQL,
  timeZone: string,
): (SQL | undefined)[] {
  const conditions: (SQL | undefined)[] = [];
  if (fields.visibility !== undefined)
    conditions.push(eq(projects.isVisibleToEveryone, fields.visibility === 'everyone'));
  if (fields.clientIds?.length) conditions.push(inArray(projects.clientId, fields.clientIds));
  for (const key of ['createdAt', 'startsOn', 'closedAt', 'desiredDueOn'] as const) {
    const range = fields.dates?.[key];
    if (range)
      conditions.push(
        dateCondition(projects[key], range, key === 'createdAt' || key === 'closedAt', timeZone),
      );
  }
  for (const [key, range] of Object.entries(fields.numbers ?? {})) {
    let column: SQL;
    if (key === 'activity') column = sql`${activitySeconds} / 3600.0`;
    else if (key === 'daysLate') column = daysLate;
    else if (isTotalSortKey(key)) {
      const value = totalSortColumn(key, totals);
      if (key === 'hoursProgress' || key === 'tasksProgress') column = sql`round(${value} * 100)`;
      else if (key === 'workedHours' || key === 'remainingHours' || key === 'totalHours')
        column = sql`(${value}) / 3600.0`;
      else column = value;
    } else continue;
    if (range.empty === true) conditions.push(isNull(column));
    else
      conditions.push(
        and(
          range.empty === false ? isNotNull(column) : undefined,
          range.min === undefined ? undefined : gte(column, range.min),
          range.max === undefined ? undefined : lte(column, range.max),
        ),
      );
  }
  return conditions;
}
