// The saved day reports, regrouped by task on disk (design: time reimport, section 6).
//
// The report comes a month at a time, and a task's time can span years, so its lines are spread
// first into bucket files (one JSON line per record, the bucket chosen by the task id), then read
// back one bucket at a time. A batch then holds whole tasks, and memory stays bounded whatever
// the size of the history (a 4 GB server once killed a big command line run).
import { existsSync } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cacheFileFor } from '../response-cache.js';
import { reportPath, type Month } from './fetch-plan.js';
import type { TaskTime } from './reconcile.js';
import { reportAnswer, type ReportRow } from './runrunit-time.js';

const BUCKETS = 512;
/** Lines kept in memory before they are appended to their bucket files. */
const FLUSH_EVERY = 20_000;

type BucketLine =
  { kind: 'task'; taskId: number } | { kind: 'cell'; taskId: number; item: ReportRow };

/** The saved day report of `month`; fails when the fetch never saved it. */
export async function readCachedReport(cacheDir: string, month: Month): Promise<ReportRow[]> {
  const file = cacheFileFor(cacheDir, reportPath(month));
  if (!existsSync(file)) {
    throw new Error(
      `Runrun.it's report for ${month.first} to ${month.last} is not saved: run --fetch first`,
    );
  }
  const answer = JSON.parse(await readFile(file, 'utf8')) as { body: unknown };
  return reportAnswer.parse(answer.body).result;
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

/**
 * Spreads the day report lines of the tasks in `scope`, from `months`, into `bucketDir`. Every task
 * in scope gets a line, so one with no Runrun.it time still comes back (with nothing).
 */
export async function bucketTaskTime(
  cacheDir: string,
  months: Month[],
  scope: ReadonlySet<number>,
  bucketDir: string,
): Promise<{ tasks: number }> {
  const writer = bucketWriter(bucketDir);
  for (const taskId of scope) await writer.add({ kind: 'task', taskId });
  for (const month of months) {
    for (const row of await readCachedReport(cacheDir, month)) {
      if (scope.has(row.task_id))
        await writer.add({ kind: 'cell', taskId: row.task_id, item: row });
    }
  }
  await writer.flush();
  return { tasks: scope.size };
}

/** The tasks of one bucket file, in task order, their lines by day. */
async function tasksOfBucket(file: string): Promise<TaskTime[]> {
  const tasks = new Map<number, TaskTime>();
  for (const text of (await readFile(file, 'utf8')).split('\n')) {
    if (text === '') continue;
    const line = JSON.parse(text) as BucketLine;
    let task = tasks.get(line.taskId);
    if (!task) {
      task = { runrunitTaskId: line.taskId, cells: [] };
      tasks.set(line.taskId, task);
    }
    if (line.kind === 'cell') task.cells.push(line.item);
  }
  for (const task of tasks.values()) task.cells.sort((a, b) => a.date.localeCompare(b.date));
  return [...tasks.values()].sort((a, b) => a.runrunitTaskId - b.runrunitTaskId);
}

/** Whole tasks in batches of at most `limits.tasks` tasks or about `limits.entries` report lines. */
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
        (batch.length >= limits.tasks || size + task.cells.length > limits.entries)
      ) {
        yield batch;
        batch = [];
        size = 0;
      }
      batch.push(task);
      size += task.cells.length;
    }
  }
  if (batch.length > 0) yield batch;
}
