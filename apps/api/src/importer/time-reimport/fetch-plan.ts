// Which requests `pnpm time:reimport --fetch` sends (design: time reimport, section 1), and which
// tasks are in scope. Pure: everything comes from dates and from the day report alone.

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

/**
 * The day report of `month`, one line per person, task, day, stage and team: the lines of
 * Runrun.it's Timesheet export. `others` expanded so nothing is lumped together.
 */
export function reportPath(month: Month): string {
  // Commas as the probes sent them (2026-12-10).
  return (
    '/reports/time_worked?group_by=user_id,task_id,date,task_status_id,team_id' +
    `&period_type=custom_range&period_start=${month.first}&period_end=${month.last}` +
    '&period_unit=day&expand_others=true'
  );
}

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
