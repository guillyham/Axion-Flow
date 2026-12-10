// `pnpm time:reimport --fetch`: asks Runrun.it for the time worked and saves every answer in the
// importer's cache (design: time reimport, section 1). It writes nothing to the database.
//
// Through the importer's own client: GET only, one request at a time with a pause, and a stop at
// the first 429. Every answer is saved before the next request, so a stopped fetch continues where
// it stopped, and a second one asks Runrun.it nothing.
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CachedSource } from '../response-cache.js';
import { RunrunitError, RunrunitRateLimitError } from '../runrunit-client.js';
import {
  addToScopeTask,
  isInScope,
  monthsBetween,
  nextDay,
  reportPath,
  typedEntriesPath,
  workPeriodsPath,
  type ScopeTask,
} from './fetch-plan.js';
import { LAST_IMPORTED_DAY, reportAnswer, typedEntry, workPeriod } from './runrunit-time.js';
import type { ReportRow, TypedEntry } from './runrunit-time.js';
import { z } from 'zod';

/** The cache is never refreshed: the time before 2026-12-08 does not change (design, §1). */
const ANY_TIME = new Date(0);

/** A runaway guard: no task has this many pages of typed entries. */
const MAX_PAGES = 1000;

/** Tasks whose periods or typed entries Runrun.it refused (4xx): their day totals will be used. */
export type RefusedTasks = { periods: number[]; typed: number[] };

const REFUSED_FILE = 'time-reimport-refused.json';

export async function readRefusedTasks(cacheDir: string): Promise<RefusedTasks> {
  const file = join(cacheDir, REFUSED_FILE);
  if (!existsSync(file)) return { periods: [], typed: [] };
  return JSON.parse(await readFile(file, 'utf8')) as RefusedTasks;
}

async function noteRefused(
  cacheDir: string,
  kind: keyof RefusedTasks,
  taskId: number,
): Promise<void> {
  const refused = await readRefusedTasks(cacheDir);
  if (refused[kind].includes(taskId)) return;
  refused[kind].push(taskId);
  await writeFile(join(cacheDir, REFUSED_FILE), JSON.stringify(refused));
}

/** Runs `ask`; a 4xx other than 429 is noted for the task and the fetch goes on. */
async function unlessRefused(
  ask: () => Promise<unknown>,
  onRefused: (status: number) => Promise<void>,
): Promise<void> {
  try {
    await ask();
  } catch (error) {
    if (error instanceof RunrunitRateLimitError || !(error instanceof RunrunitError)) throw error;
    if (error.status === null || error.status < 400 || error.status >= 500) throw error;
    await onRefused(error.status);
  }
}

export type FetchOptions = {
  /** RR_RUNRUNIT_DIR, where refusals are noted next to the answers. */
  cacheDir: string;
  /** The first day of the day report: the oldest imported day. */
  firstDay: string;
  /** The first day of the scope (`--from`). */
  from: string;
  /** Runrun.it ids of tasks with an imported entry dated on or after `from`. */
  importedTaskIdsFrom: ReadonlySet<number>;
  log(line: string): void;
};

/** The day report of every month, checked whole: a report that lumped rows into `others` stops. */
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

/** What the day report says about every task, reading the months one by one. */
async function tasksOfReport(
  source: CachedSource,
  options: FetchOptions,
): Promise<{ months: number; tasks: Map<number, ScopeTask & { lastDay: string }> }> {
  const months = monthsBetween(options.firstDay, LAST_IMPORTED_DAY);
  const tasks = new Map<number, ScopeTask & { lastDay: string }>();
  for (const month of months) {
    for (const row of await readReport(source, reportPath(month))) {
      let task = tasks.get(row.task_id);
      if (!task) {
        task = {
          hasTimerTime: false,
          typedSeconds: 0,
          firstTypedDay: null,
          lastTypedDay: null,
          lastDay: row.date,
        };
        tasks.set(row.task_id, task);
      }
      if (row.date > task.lastDay) task.lastDay = row.date;
      addToScopeTask(task, row);
    }
    options.log(`Day report ${month.first} to ${month.last}: saved`);
  }
  return { months: months.length, tasks };
}

/**
 * Every typed entry of a task, page by page until a page is empty or repeats what came before
 * (Runrun.it's page size is not documented).
 */
export async function readTypedPages(
  source: CachedSource,
  taskId: number,
  range?: { from: string; before: string },
): Promise<TypedEntry[]> {
  const entries: TypedEntry[] = [];
  const seen = new Set<number>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const answer = z
      .array(typedEntry)
      .parse(await source.get(typedEntriesPath(taskId, page, range), ANY_TIME));
    const fresh = answer.filter((entry) => !seen.has(entry.id));
    if (fresh.length === 0) break;
    for (const entry of fresh) {
      seen.add(entry.id);
      entries.push(entry);
    }
  }
  return entries;
}

const typedSecondsUpToCutoff = (entries: TypedEntry[]) =>
  entries
    .filter((entry) => entry.date_to_apply <= LAST_IMPORTED_DAY)
    .reduce((sum, entry) => sum + entry.seconds, 0);

/**
 * A task's typed entries. When they miss some of the report's typed seconds (Runrun.it's default
 * one-month window), asks once more with the report's days; an answer Runrun.it refuses is left
 * for the reconciliation to fall back on the day totals.
 */
async function fetchTypedEntries(
  source: CachedSource,
  taskId: number,
  task: ScopeTask,
  log: (line: string) => void,
): Promise<void> {
  const entries = await readTypedPages(source, taskId);
  if (typedSecondsUpToCutoff(entries) === task.typedSeconds) return;
  const range = { from: task.firstTypedDay!, before: nextDay(task.lastTypedDay!) };
  try {
    await readTypedPages(source, taskId, range);
  } catch (error) {
    if (error instanceof RunrunitRateLimitError || !(error instanceof RunrunitError)) throw error;
    log(
      `Task ${taskId}: Runrun.it refused its typed entries by date (${error.status}); its day totals will be used`,
    );
  }
}

/** Fetches and saves the day report, then the timer periods and typed entries of tasks in scope. */
export async function fetchRunrunitTime(
  source: CachedSource,
  options: FetchOptions,
): Promise<{ months: number; scopeTasks: number; requests: number }> {
  const { months, tasks } = await tasksOfReport(source, options);
  const scope = new Set<number>(options.importedTaskIdsFrom);
  for (const [taskId, task] of tasks) {
    if (isInScope(taskId, task.lastDay, options.importedTaskIdsFrom, options.from))
      scope.add(taskId);
  }
  options.log(`${scope.size} tasks in scope from ${options.from}`);

  let done = 0;
  for (const taskId of [...scope].sort((a, b) => a - b)) {
    const task = tasks.get(taskId);
    if (task?.hasTimerTime) {
      await unlessRefused(
        async () => z.array(workPeriod).parse(await source.get(workPeriodsPath(taskId), ANY_TIME)),
        async (status) => {
          options.log(
            `Task ${taskId}: Runrun.it refused its timer periods (${status}); its day totals will be used`,
          );
          await noteRefused(options.cacheDir, 'periods', taskId);
        },
      );
    }
    if (task?.firstTypedDay) {
      const typedTask = task;
      await unlessRefused(
        () => fetchTypedEntries(source, taskId, typedTask, options.log),
        async (status) => {
          options.log(
            `Task ${taskId}: Runrun.it refused its typed entries (${status}); its day totals will be used`,
          );
          await noteRefused(options.cacheDir, 'typed', taskId);
        },
      );
    }
    done += 1;
    if (done % 100 === 0) options.log(`${done} of ${scope.size} tasks saved`);
  }
  return { months, scopeTasks: scope.size, requests: source.counts.fetched };
}
