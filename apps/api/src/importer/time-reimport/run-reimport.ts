// `pnpm time:reimport --dry-run` and `--apply` (design: time reimport, sections 5 and 6).
//
// Both read the saved Runrun.it answers task by task (task-buckets.ts), reconcile each task in
// scope against the day report (reconcile.ts) and write the report. The dry run stops there. The
// apply first refuses if any Runrun.it person is not matched (the owner maps them), saves every
// imported entry as it was (before.jsonl, for the change file and its undo), then replaces the
// tasks' imported time one batch at a time, each batch one command and one transaction: a stopped
// run continues where it stopped, and a finished one run again changes nothing.
import { existsSync } from 'node:fs';
import { appendFile, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tasks, timeEntries, users, type Db } from '@rr/db';
import { withTempDir } from '@rr/db/temp-dirs';
import { and, asc, eq, gt, inArray, lte, ne, sql } from 'drizzle-orm';
import { executeCommand } from '../../commands/bus.js';
import { companyTimeZone } from '../../commands/company-time-zone.js';
import { importerActor } from '../imported-rows.js';
import { isInScope, monthsBetween } from './fetch-plan.js';
import {
  firstRunrunitDay,
  importedSecondsByPersonAndMonth,
  importedTaskIdsFrom,
  monthOf,
} from './imported-state.js';
import { loadIds, readPeopleMapping, type RunrunitIds } from './matching.js';
import { findingKinds, reconcileTask, type Finding, type WantedEntry } from './reconcile.js';
import { reimportTimeCommand, sameEntries } from './reimport-command.js';
import {
  addSeconds,
  appendFindings,
  startFindings,
  totalDifference,
  writeEmptiedTasks,
  writeReport,
  type Totals,
} from './run-report.js';
import { LAST_IMPORTED_DAY } from './runrunit-time.js';
import { bucketTaskTime, readCachedReport, readTaskBatches } from './task-buckets.js';
import type { TaskTime } from './reconcile.js';

/** At most this many tasks, or about this many Runrun.it records, per batch (design §6). */
export const BATCH_LIMITS = { tasks: 200, entries: 5000 };

export type ReimportOptions = {
  db: Db;
  companyId: string;
  /** RR_RUNRUNIT_DIR: where `--fetch` saved Runrun.it's answers. */
  cacheDir: string;
  /** Where the report, run.json and before.jsonl go: outside the repository. */
  outDir: string;
  from: string;
  peopleFile?: string;
  apply: boolean;
  now(): Date;
  log(line: string): void;
  batchLimits?: { tasks: number; entries: number };
  /** Tests only: called before each batch is written, to stop a run halfway. */
  onBatch?(index: number): void;
};

export type RunSummary = {
  batches: number;
  unchanged: number;
  replaced: number;
  findings: Record<Finding['kind'], number>;
  differenceSeconds: number;
};

/** What one run is about, kept in run.json so every later step uses the same. */
export type RunSettings = {
  from: string;
  firstDay: string;
  /** Set by --apply before its first write; --export takes the run's events from then on. */
  startedAt?: string;
  /** Set when an --apply went through every batch; --export needs it. */
  finishedAt?: string;
};

export const RUN_FILE = 'run.json';
export const BEFORE_FILE = 'before.jsonl';

/** The run's settings: saved by its first step, and a later step with another `--from` refused. */
export async function runSettings(
  outDir: string,
  db: Db,
  companyId: string,
  from: string,
): Promise<RunSettings> {
  const file = join(outDir, RUN_FILE);
  if (existsSync(file)) {
    const saved = JSON.parse(await readFile(file, 'utf8')) as RunSettings;
    if (saved.from !== from) {
      throw new Error(
        `${file} is a run from ${saved.from}; use --from=${saved.from} or another --out`,
      );
    }
    return saved;
  }
  const settings = { from, firstDay: await firstRunrunitDay(db, companyId) };
  await writeFile(file, JSON.stringify(settings, null, 2));
  return settings;
}

const personKey = (ids: RunrunitIds, runrunitUserId: string | null) =>
  (runrunitUserId === null ? undefined : ids.users.get(runrunitUserId)) ??
  `runrunit:${runrunitUserId ?? 'nobody'}`;

/** Runrun.it's seconds from `from` on, by person and month, and the tasks in scope. */
async function readReportTotals(
  options: ReimportOptions,
  settings: RunSettings,
  ids: RunrunitIds,
  totals: Totals,
): Promise<Set<number>> {
  const importedFrom = await importedTaskIdsFrom(options.db, options.companyId, options.from);
  const lastDay = new Map<number, string>();
  for (const month of monthsBetween(settings.firstDay, LAST_IMPORTED_DAY)) {
    for (const row of await readCachedReport(options.cacheDir, month)) {
      if (row.date > (lastDay.get(row.task_id) ?? '')) lastDay.set(row.task_id, row.date);
      if (row.date >= options.from) {
        addSeconds(totals, personKey(ids, row.user_id), monthOf(row.date), 'runrunit', row.time);
      }
    }
  }
  const scope = new Set(importedFrom);
  for (const [taskId, day] of lastDay) {
    if (isInScope(taskId, day, importedFrom, options.from)) scope.add(taskId);
  }
  return scope;
}

type ReconciledTask = {
  runrunitTaskId: number;
  taskId: string | null;
  wanted: WantedEntry[];
  findings: Finding[];
};

function reconcileBatch(batch: TaskTime[], ids: RunrunitIds, timeZone: string): ReconciledTask[] {
  return batch.map((task) => {
    const taskId = ids.tasks.get(task.runrunitTaskId) ?? null;
    const result = reconcileTask(
      task,
      { taskId, userIds: ids.users, stageIds: ids.stages },
      timeZone,
    );
    return { runrunitTaskId: task.runrunitTaskId, taskId, ...result };
  });
}

/** The imported entries of the batch's tasks as they are now. */
async function storedEntries(db: Db, taskIds: string[]) {
  if (taskIds.length === 0) return [];
  return db
    .select()
    .from(timeEntries)
    .where(and(inArray(timeEntries.taskId, taskIds), eq(timeEntries.source, 'imported')));
}

type PlanResult = {
  batches: number;
  findingCounts: Record<Finding['kind'], number>;
  unknownPeople: Set<string>;
  counts: { tasks: number; removedEntries: number; addedEntries: number; emptiedTasks: number };
};

/** Reconciles every task in scope and adds its "after" to the totals; writes nothing to the database. */
async function planAll(
  options: ReimportOptions,
  bucketDir: string,
  ids: RunrunitIds,
  timeZone: string,
  totals: Totals,
): Promise<PlanResult> {
  const findingCounts = Object.fromEntries(findingKinds.map((kind) => [kind, 0])) as Record<
    Finding['kind'],
    number
  >;
  const unknownPeople = new Set<string>();
  const counts = { tasks: 0, removedEntries: 0, addedEntries: 0, emptiedTasks: 0 };
  const emptied: { runrunitTaskId: number; seconds: number }[] = [];
  let batches = 0;
  await startFindings(options.outDir);
  for await (const batch of readTaskBatches(bucketDir, options.batchLimits ?? BATCH_LIMITS)) {
    batches += 1;
    const reconciled = reconcileBatch(batch, ids, timeZone);
    const stored = await storedEntries(
      options.db,
      reconciled.flatMap((task) => (task.taskId === null ? [] : [task.taskId])),
    );
    for (const task of reconciled) {
      counts.tasks += 1;
      for (const finding of task.findings) {
        findingCounts[finding.kind] += 1;
        if (finding.kind === 'unknown_person')
          unknownPeople.add(finding.runrunitUserId ?? 'nobody');
      }
      await appendFindings(options.outDir, task.findings);
      const current = stored.filter((row) => row.taskId === task.taskId);
      if (task.taskId === null || sameEntries(current, task.wanted)) continue;
      for (const row of current) {
        if (row.workedOn >= options.from)
          addSeconds(totals, row.userId, monthOf(row.workedOn), 'after', -row.durationSeconds);
      }
      for (const entry of task.wanted) {
        if (entry.workedOn >= options.from)
          addSeconds(totals, entry.userId, monthOf(entry.workedOn), 'after', entry.durationSeconds);
      }
      counts.removedEntries += current.length;
      counts.addedEntries += task.wanted.length;
      if (task.wanted.length === 0 && current.length > 0) {
        emptied.push({
          runrunitTaskId: task.runrunitTaskId,
          seconds: current.reduce((sum, row) => sum + row.durationSeconds, 0),
        });
      }
    }
  }
  counts.emptiedTasks = emptied.length;
  await writeEmptiedTasks(options.outDir, emptied);
  return { batches, findingCounts, unknownPeople, counts };
}

/** Adds `fields` to run.json. */
async function noteInRun(outDir: string, fields: Partial<RunSettings>): Promise<RunSettings> {
  const file = join(outDir, RUN_FILE);
  const settings = { ...(JSON.parse(await readFile(file, 'utf8')) as RunSettings), ...fields };
  await writeFile(file, JSON.stringify(settings, null, 2));
  return settings;
}

/**
 * Notes when the run started (before any of its events, so --export finds them all), then saves
 * every imported entry of the company as it is now, once per run, page by page.
 */
async function saveBeforeOnce(options: ReimportOptions): Promise<void> {
  const settings = JSON.parse(
    await readFile(join(options.outDir, RUN_FILE), 'utf8'),
  ) as RunSettings;
  // An earlier apply's finish says nothing about this one until it ends too.
  await noteInRun(options.outDir, {
    startedAt: settings.startedAt ?? options.now().toISOString(),
    finishedAt: undefined,
  });
  const file = join(options.outDir, BEFORE_FILE);
  if (existsSync(file)) return;
  await writeFile(`${file}.tmp`, '');
  let after = '';
  for (;;) {
    const page = await options.db
      .select()
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.companyId, options.companyId),
          eq(timeEntries.source, 'imported'),
          gt(timeEntries.id, after),
        ),
      )
      .orderBy(asc(timeEntries.id))
      .limit(5000);
    if (page.length === 0) break;
    const lines = page.map((row) => JSON.stringify(row) + '\n');
    await appendFile(`${file}.tmp`, lines.join(''));
    after = page.at(-1)!.id;
  }
  await rename(`${file}.tmp`, file);
}

/** Writes every batch, one command each. */
async function applyAll(
  options: ReimportOptions,
  bucketDir: string,
  ids: RunrunitIds,
  timeZone: string,
) {
  const counts = { unchanged: 0, replaced: 0 };
  let index = 0;
  for await (const batch of readTaskBatches(bucketDir, options.batchLimits ?? BATCH_LIMITS)) {
    options.onBatch?.(index);
    index += 1;
    const reconciled = reconcileBatch(batch, ids, timeZone).filter((task) => task.taskId !== null);
    const input = {
      tasks: reconciled.map((task) => ({ taskId: task.taskId!, wanted: task.wanted })),
    };
    const ctx = { actor: importerActor(options.companyId), now: options.now() };
    const { result } = await executeCommand(options.db, ctx, reimportTimeCommand, input);
    counts.unchanged += result.unchanged;
    counts.replaced += result.replaced;
    options.log(
      `Batch ${index}: ${result.replaced} tasks replaced, ${result.unchanged} already right`,
    );
  }
  return counts;
}

/** Time registered in Axion Flow on days up to the cutoff: listed, never touched. */
async function nativeBeforeCutoff(db: Db, companyId: string) {
  const rows = await db
    .select({
      person: users.name,
      taskNumber: tasks.number,
      day: timeEntries.workedOn,
      source: timeEntries.source,
      seconds: sql<number>`sum(${timeEntries.durationSeconds})::int`,
    })
    .from(timeEntries)
    .innerJoin(users, eq(users.id, timeEntries.userId))
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .where(
      and(
        eq(timeEntries.companyId, companyId),
        ne(timeEntries.source, 'imported'),
        lte(timeEntries.workedOn, LAST_IMPORTED_DAY),
      ),
    )
    .groupBy(users.name, tasks.number, timeEntries.workedOn, timeEntries.source)
    .orderBy(users.name, tasks.number, timeEntries.workedOn);
  return rows;
}

async function peopleNames(db: Db, companyId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.companyId, companyId));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** The dry run, or with `apply` the real run on this database. */
export async function runReimport(options: ReimportOptions): Promise<RunSummary> {
  const { db, companyId } = options;
  const settings = await runSettings(options.outDir, db, companyId, options.from);
  const timeZone = await companyTimeZone(db, companyId);
  const mapping = options.peopleFile
    ? await readPeopleMapping(options.peopleFile, db, companyId)
    : new Map();
  const ids = await loadIds(db, companyId, mapping);
  const totals: Totals = new Map();
  const scope = await readReportTotals(options, settings, ids, totals);
  for (const row of await importedSecondsByPersonAndMonth(db, companyId, options.from)) {
    addSeconds(totals, row.userId, row.month, 'now', Number(row.seconds));
    addSeconds(totals, row.userId, row.month, 'after', Number(row.seconds));
  }
  options.log(`${scope.size} tasks in scope from ${options.from}`);

  return withTempDir('time-reimport-buckets', async (bucketDir) => {
    await bucketTaskTime(
      options.cacheDir,
      monthsBetween(settings.firstDay, LAST_IMPORTED_DAY),
      scope,
      bucketDir,
    );
    const plan = await planAll(options, bucketDir, ids, timeZone, totals);
    await writeReport(options.outDir, {
      from: options.from,
      apply: options.apply,
      totals,
      names: await peopleNames(db, companyId),
      findingCounts: plan.findingCounts,
      counts: plan.counts,
      native: await nativeBeforeCutoff(db, companyId),
    });
    const summary = {
      batches: plan.batches,
      unchanged: 0,
      replaced: 0,
      findings: plan.findingCounts,
      differenceSeconds: totalDifference(totals),
    };
    if (!options.apply) return summary;
    if (plan.findingCounts.not_fetched > 0) {
      throw new Error(
        `${plan.findingCounts.not_fetched} lines of Runrun.it time have no saved periods or typed entries ` +
          '(findings.csv, not_fetched): run --fetch until it finishes; nothing was changed',
      );
    }
    if (plan.unknownPeople.size > 0) {
      throw new Error(
        `Runrun.it people not matched here: ${[...plan.unknownPeople].join(', ')}. ` +
          'Map each to a username in a CSV (runrunit_id,username) and pass it with --people; nothing was changed',
      );
    }
    await saveBeforeOnce(options);
    const applied = await applyAll(options, bucketDir, ids, timeZone);
    await noteInRun(options.outDir, { finishedAt: options.now().toISOString() });
    return { ...summary, ...applied };
  });
}
