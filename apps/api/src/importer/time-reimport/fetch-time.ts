// `pnpm time:reimport --fetch`: asks Runrun.it for its day report, month by month, and saves every
// answer in the importer's cache (design: time reimport, section 1). It writes nothing to the
// database.
//
// Through the importer's own client: GET only, one request at a time with a pause, and a stop at
// the first 429. Every answer is saved before the next request, so a stopped fetch continues where
// it stopped, and a second one asks Runrun.it nothing.
import type { CachedSource } from '../response-cache.js';
import { isInScope, monthsBetween, reportPath } from './fetch-plan.js';
import { LAST_IMPORTED_DAY, reportAnswer, type ReportRow } from './runrunit-time.js';

/** The cache is never refreshed: the time before 2026-12-08 does not change (design, §1). */
const ANY_TIME = new Date(0);

export type FetchOptions = {
  /** The first day of the day report: the oldest imported task's creation in Runrun.it. */
  firstDay: string;
  /** The first day of the scope (`--from`). */
  from: string;
  /** Runrun.it ids of tasks with an imported entry dated on or after `from`. */
  importedTaskIdsFrom: ReadonlySet<number>;
  log(line: string): void;
};

/** A day report, checked whole: one that lumped rows into `others` stops the fetch. */
export async function readReport(source: CachedSource, path: string): Promise<ReportRow[]> {
  const answer = reportAnswer.parse(await source.get(path, ANY_TIME));
  if ((answer.others ?? []).length > 0) {
    throw new Error(
      `Runrun.it's report ${path} put some time in "others" instead of listing it; ` +
        'nothing is guessed, so the fetch stops',
    );
  }
  return answer.result;
}

/** Fetches and saves the day report of every month; says how many tasks are in scope. */
export async function fetchRunrunitTime(
  source: CachedSource,
  options: FetchOptions,
): Promise<{ months: number; scopeTasks: number; requests: number }> {
  const months = monthsBetween(options.firstDay, LAST_IMPORTED_DAY);
  const lastDay = new Map<number, string>();
  for (const month of months) {
    for (const row of await readReport(source, reportPath(month))) {
      if (row.date > (lastDay.get(row.task_id) ?? '')) lastDay.set(row.task_id, row.date);
    }
    options.log(`Day report ${month.first} to ${month.last}: saved`);
  }
  const scope = new Set(options.importedTaskIdsFrom);
  for (const [taskId, day] of lastDay) {
    if (isInScope(taskId, day, options.importedTaskIdsFrom, options.from)) scope.add(taskId);
  }
  return { months: months.length, scopeTasks: scope.size, requests: source.counts.fetched };
}
