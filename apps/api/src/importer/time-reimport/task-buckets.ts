// The saved Runrun.it answers, regrouped by task on disk (design: time reimport, section 6).
//
// The day report comes a month at a time, and a task's time can span years, so the answers are
// spread first into bucket files (one JSON line per record, the bucket chosen by the task id),
// then read back one bucket at a time. A batch then holds whole tasks, and memory stays bounded
// whatever the size of the history (a 4 GB server once killed a big command line run).
import { existsSync } from 'node:fs';
import { appendFile, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { cacheFileFor } from '../response-cache.js';
import { reportPath, workPeriodsPath, type Month } from './fetch-plan.js';
import { readRefusedTasks } from './fetch-time.js';
import type { TaskTime } from './reconcile.js';
import { reportAnswer, typedEntry, workPeriod, type ReportRow } from './runrunit-time.js';

const BUCKETS = 512;
/** Lines kept in memory before they are appended to their bucket files. */
const FLUSH_EVERY = 20_000;

type BucketLine =
  | { kind: 'task'; taskId: number; fetched: TaskTime['fetched'] }
  | { kind: 'cell' | 'period' | 'typed'; taskId: number; item: unknown };

/** A saved answer's body, or null when the fetch did not save one. */
async function cachedBody(cacheDir: string, path: string): Promise<unknown> {
  const file = cacheFileFor(cacheDir, path);
  if (!existsSync(file)) return null;
  return (JSON.parse(await readFile(file, 'utf8')) as { body: unknown }).body;
}

/** The saved day report of `month`; fails when the fetch never saved it. */
export async function readCachedReport(cacheDir: string, month: Month): Promise<ReportRow[]> {
  const body = await cachedBody(cacheDir, reportPath(month));
  if (body === null) {
    throw new Error(
      `Runrun.it's report for ${month.first} to ${month.last} is not saved: run --fetch first`,
    );
  }
  return reportAnswer.parse(body).result;
}

/** Collects lines by bucket and appends them to the files now and then. */
function bucketWriter(bucketDir: string) {
  const pending = new Map<number, string[]>();
  let count = 0;
  async function flush() {
    for (const [bucket, lines] of pending) {
      await appendFile(join(bucketDir, `${bucket}.jsonl`), lines.join('\n') + '\n');
    }
    pending.clear();
    count = 0;
  }
  return {
    async add(line: BucketLine) {
      const bucket = line.taskId % BUCKETS;
      const lines = pending.get(bucket) ?? [];
      lines.push(JSON.stringify(line));
      pending.set(bucket, lines);
      count += 1;
      if (count >= FLUSH_EVERY) await flush();
    },
    flush,
  };
}

/** The saved typed-entry pages of every task, by Runrun.it task id (file names say which). */
async function typedEntryFiles(cacheDir: string): Promise<Map<number, string[]>> {
  const folder = join(cacheDir, 'responses', 'manual_work_periods');
  const files = new Map<number, string[]>();
  if (!existsSync(folder)) return files;
  for (const name of await readdir(folder)) {
    const match = /^manual_work_periods_task_id=(\d+)_.*\.json$/.exec(name);
    if (!match) continue;
    const taskId = Number(match[1]);
    files.set(taskId, [...(files.get(taskId) ?? []), join(folder, name)]);
  }
  return files;
}

/**
 * Spreads the saved answers of the tasks in `scope` into `bucketDir`: their day report lines from
 * `months`, their timer periods and their typed entries. Every task in scope gets a line, so one
 * with no Runrun.it time still comes back (with nothing). Fails when a month was never fetched.
 */
export async function bucketTaskTime(
  cacheDir: string,
  months: Month[],
  scope: ReadonlySet<number>,
  bucketDir: string,
): Promise<{ tasks: number }> {
  const writer = bucketWriter(bucketDir);
  const typedFiles = await typedEntryFiles(cacheDir);
  const refused = await readRefusedTasks(cacheDir);
  for (const taskId of scope) {
    const fetched = {
      periods:
        existsSync(cacheFileFor(cacheDir, workPeriodsPath(taskId))) ||
        refused.periods.includes(taskId),
      typed: typedFiles.has(taskId) || refused.typed.includes(taskId),
    };
    await writer.add({ kind: 'task', taskId, fetched });
  }
  for (const month of months) {
    for (const row of await readCachedReport(cacheDir, month)) {
      if (scope.has(row.task_id))
        await writer.add({ kind: 'cell', taskId: row.task_id, item: row });
    }
  }
  for (const taskId of scope) {
    const periods = await cachedBody(cacheDir, workPeriodsPath(taskId));
    for (const item of z.array(workPeriod).parse(periods ?? [])) {
      await writer.add({ kind: 'period', taskId, item });
    }
    for (const file of typedFiles.get(taskId) ?? []) {
      const page = (JSON.parse(await readFile(file, 'utf8')) as { body: unknown }).body;
      for (const item of z.array(typedEntry).parse(page))
        await writer.add({ kind: 'typed', taskId, item });
    }
  }
  await writer.flush();
  return { tasks: scope.size };
}

/** The tasks of one bucket file, in task order. */
async function tasksOfBucket(file: string): Promise<TaskTime[]> {
  const tasks = new Map<number, TaskTime>();
  for (const text of (await readFile(file, 'utf8')).split('\n')) {
    if (text === '') continue;
    const line = JSON.parse(text) as BucketLine;
    let task = tasks.get(line.taskId);
    if (!task) {
      task = {
        runrunitTaskId: line.taskId,
        cells: [],
        periods: [],
        typed: [],
        fetched: { periods: false, typed: false },
      };
      tasks.set(line.taskId, task);
    }
    if (line.kind === 'task') task.fetched = line.fetched;
    if (line.kind === 'cell') task.cells.push(line.item as TaskTime['cells'][number]);
    if (line.kind === 'period') task.periods.push(line.item as TaskTime['periods'][number]);
    if (line.kind === 'typed') task.typed.push(line.item as TaskTime['typed'][number]);
  }
  for (const task of tasks.values()) task.cells.sort((a, b) => a.date.localeCompare(b.date));
  return [...tasks.values()].sort((a, b) => a.runrunitTaskId - b.runrunitTaskId);
}

const sizeOf = (task: TaskTime) => task.cells.length + task.periods.length + task.typed.length;

/** Whole tasks in batches of at most `limits.tasks` tasks or about `limits.entries` records. */
export async function* readTaskBatches(
  bucketDir: string,
  limits: { tasks: number; entries: number },
): AsyncIterable<TaskTime[]> {
  let batch: TaskTime[] = [];
  let size = 0;
  for (let bucket = 0; bucket < BUCKETS; bucket++) {
    const file = join(bucketDir, `${bucket}.jsonl`);
    if (!existsSync(file)) continue;
    for (const task of await tasksOfBucket(file)) {
      if (
        batch.length > 0 &&
        (batch.length >= limits.tasks || size + sizeOf(task) > limits.entries)
      ) {
        yield batch;
        batch = [];
        size = 0;
      }
      batch.push(task);
      size += sizeOf(task);
    }
  }
  if (batch.length > 0) yield batch;
}
