// Which requests `pnpm time:reimport --fetch` sends (design: time reimport, section 1). Pure: the
// paths and the scope come from dates and from the day report alone.
import type { ReportRow } from './runrunit-time.js';

/** A calendar month, or the part of it inside the range: first and last day, `YYYY-MM-DD`. */
export type Month = { first: string; last: string };

const lastDayOfMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

/** The months from `from` to `to`, both included; the first and last cut to the range. */
export function monthsBetween(from: string, to: string): Month[] {
  const months: Month[] = [];
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  while (`${year}-${String(month).padStart(2, '0')}` <= to.slice(0, 7)) {
    const first = `${year}-${String(month).padStart(2, '0')}-01`;
    const last = lastDayOfMonth(year, month);
    months.push({ first: first < from ? from : first, last: last > to ? to : last });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/** The day after `day`. */
export function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** The day report of `month`: one line per person, task and day. */
export function reportPath(month: Month): string {
  // Commas as the probe sent them (2026-12-10); `others` expanded so nothing is lumped together.
  return (
    '/reports/time_worked?group_by=user_id,task_id,date&period_type=custom_range' +
    `&period_start=${month.first}&period_end=${month.last}&period_unit=day&expand_others=true`
  );
}

/** Every timer period of a task (Runrun.it needs a filter; by task it gives them all). */
export function workPeriodsPath(taskId: number): string {
  return `/work_periods?task_id=${taskId}`;
}

/**
 * A page of a task's typed entries. Without `range`, Runrun.it may give only the last month's
 * (its documentation's default window); `range` asks for those days explicitly.
 */
export function typedEntriesPath(
  taskId: number,
  page: number,
  range?: { from: string; before: string },
): string {
  const dates = range ? `&from=${range.from}&before=${range.before}` : '';
  return `/manual_work_periods?task_id=${taskId}${dates}&page=${page}`;
}

/** What the day report says about one task in scope, for what to ask about it. */
export type ScopeTask = {
  hasTimerTime: boolean;
  typedSeconds: number;
  firstTypedDay: string | null;
  lastTypedDay: string | null;
};

/**
 * The tasks in scope (design: "this year"): a report line on or after `from`, or an imported entry
 * dated on or after it (`importedTaskIdsFrom`, Runrun.it ids).
 */
export function isInScope(
  taskId: number,
  lastReportDay: string | undefined,
  importedTaskIdsFrom: ReadonlySet<number>,
  from: string,
): boolean {
  return importedTaskIdsFrom.has(taskId) || (lastReportDay !== undefined && lastReportDay >= from);
}

/** Adds a report line to what is known of its task. */
export function addToScopeTask(task: ScopeTask, row: ReportRow): void {
  if (row.automatic_time !== 0) task.hasTimerTime = true;
  if (row.manual_time === 0) return;
  task.typedSeconds += row.manual_time;
  if (task.firstTypedDay === null || row.date < task.firstTypedDay) task.firstTypedDay = row.date;
  if (task.lastTypedDay === null || row.date > task.lastTypedDay) task.lastTypedDay = row.date;
}
