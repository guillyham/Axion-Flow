// `pnpm time:reimport --check` (design: time reimport, section 7): after the run, our imported
// hours per person and month against Runrun.it's day report, and, for each of the owner's
// "Timesheet por cliente" exports, every hour per task, person and day of its tasks. Reads only.
// Names are matched only here, against the exports (which name people, not ids).
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tasks, timeEntries, users, type Db } from '@rr/db';
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { monthsBetween } from './fetch-plan.js';
import { importedSecondsByPersonAndMonth, monthOf } from './imported-state.js';
import { loadIds } from './matching.js';
import { readReferenceWorkbook, type ReferenceRow } from './reference-xlsx.js';
import { runSettings } from './run-reimport.js';
import { LAST_IMPORTED_DAY } from './runrunit-time.js';
import { readCachedReport } from './task-buckets.js';

export type CheckOptions = {
  db: Db;
  companyId: string;
  cacheDir: string;
  outDir: string;
  from: string;
  referenceFiles: string[];
};

type Difference = {
  against: string;
  person: string;
  taskNumber?: number;
  period: string;
  ours: number;
  reference: number | null;
};

/** A name as people would read it alike: no accents, no case, single spaces. */
export const foldName = (name: string) =>
  name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Our imported seconds per person and month against Runrun.it's report, from `from` on. Fills
 * `byRunrunitName`: our people by the name Runrun.it gives them (folded), which its exports use.
 */
async function againstReport(
  options: CheckOptions,
  names: Map<string, string>,
  byRunrunitName: Map<string, string[]>,
): Promise<Difference[]> {
  const settings = await runSettings(options.outDir, options.db, options.companyId, options.from);
  const ids = await loadIds(options.db, options.companyId, new Map());
  const runrunit = new Map<string, number>();
  for (const month of monthsBetween(settings.firstDay, LAST_IMPORTED_DAY)) {
    for (const row of await readCachedReport(options.cacheDir, month)) {
      if (row.date < options.from) continue;
      const ourId = row.user_id === null ? undefined : ids.users.get(row.user_id);
      const person = ourId ?? `runrunit:${row.user_id}`;
      if (ourId !== undefined && row.user_name) {
        const named = byRunrunitName.get(foldName(row.user_name)) ?? [];
        if (!named.includes(ourId)) byRunrunitName.set(foldName(row.user_name), [...named, ourId]);
      }
      const key = `${person} ${monthOf(row.date)}`;
      runrunit.set(key, (runrunit.get(key) ?? 0) + row.time);
    }
  }
  const ours = new Map<string, number>();
  for (const row of await importedSecondsByPersonAndMonth(
    options.db,
    options.companyId,
    options.from,
  )) {
    ours.set(`${row.userId} ${row.month}`, Number(row.seconds));
  }
  const differences: Difference[] = [];
  for (const key of new Set([...runrunit.keys(), ...ours.keys()])) {
    const [person, month] = key.split(' ') as [string, string];
    const reference = runrunit.get(key) ?? 0;
    const mine = ours.get(key) ?? 0;
    if (mine !== reference) {
      differences.push({
        against: 'Runrun.it report',
        person: names.get(person) ?? person,
        period: month,
        ours: mine,
        reference,
      });
    }
  }
  return differences;
}

/** Our seconds of every source per task number, person and day, for `taskNumbers` and the days. */
async function oursByTaskPersonDay(
  db: Db,
  companyId: string,
  taskNumbers: number[],
  from: string,
  to: string,
) {
  if (taskNumbers.length === 0) return [];
  return db
    .select({
      taskNumber: tasks.number,
      userId: timeEntries.userId,
      day: timeEntries.workedOn,
      seconds: sql<number>`sum(${timeEntries.durationSeconds})::int`,
    })
    .from(timeEntries)
    .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
    .where(
      and(
        eq(timeEntries.companyId, companyId),
        inArray(tasks.number, taskNumbers),
        gte(timeEntries.workedOn, from),
        lte(timeEntries.workedOn, to),
      ),
    )
    .groupBy(tasks.number, timeEntries.userId, timeEntries.workedOn);
}

/** One export against our hours of its tasks, up to the cutoff (later days are Axion Flow's own). */
async function againstWorkbook(
  options: CheckOptions,
  file: string,
  people: {
    byRunrunitName: Map<string, string[]>;
    byFoldedName: Map<string, string[]>;
    names: Map<string, string>;
  },
  unmatchedNames: Set<string>,
): Promise<Difference[]> {
  const reference = await readReferenceWorkbook(file);
  const rows = reference.rows.filter((row) => row.day <= LAST_IMPORTED_DAY);
  const to = reference.to > LAST_IMPORTED_DAY ? LAST_IMPORTED_DAY : reference.to;
  const taskNumbers = [...new Set(rows.map((row) => row.taskNumber))];
  const ours = await oursByTaskPersonDay(
    options.db,
    options.companyId,
    taskNumbers,
    reference.from,
    to,
  );
  const oursByKey = new Map(
    ours.map((row) => [`${row.taskNumber} ${row.userId} ${row.day}`, row.seconds]),
  );
  // Two people can share a name (a former account and a new one): the one with hours here counts.
  const withHours = new Set(ours.map((row) => row.userId));
  const fileByKey = new Map<string, ReferenceRow>();
  const differences: Difference[] = [];
  for (const row of rows) {
    // Runrun.it's name for the person first (its report pairs it with their id), then ours.
    const folded = foldName(row.personName);
    let matches = people.byRunrunitName.get(folded) ?? people.byFoldedName.get(folded) ?? [];
    if (matches.length > 1) matches = matches.filter((userId) => withHours.has(userId));
    if (matches.length !== 1) {
      if (!unmatchedNames.has(row.personName)) {
        unmatchedNames.add(row.personName);
        differences.push({
          against: file,
          person: row.personName,
          period: 'name not matched',
          ours: 0,
          reference: null,
        });
      }
      continue;
    }
    const key = `${row.taskNumber} ${matches[0]} ${row.day}`;
    const earlier = fileByKey.get(key);
    // Two spellings of one person's name on the same task and day are added up.
    fileByKey.set(key, earlier ? { ...row, seconds: earlier.seconds + row.seconds } : row);
  }
  for (const key of new Set([...fileByKey.keys(), ...oursByKey.keys()])) {
    const [taskNumber, userId, day] = key.split(' ') as [string, string, string];
    const mine = oursByKey.get(key) ?? 0;
    const theirs = fileByKey.get(key)?.seconds ?? 0;
    if (mine !== theirs) {
      differences.push({
        against: file,
        person: people.names.get(userId) ?? userId,
        taskNumber: Number(taskNumber),
        period: day,
        ours: mine,
        reference: theirs,
      });
    }
  }
  return differences;
}

const csvCell = (value: string | number | null | undefined) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

async function writeCheck(
  outDir: string,
  differences: Difference[],
  unmatchedNames: Set<string>,
): Promise<void> {
  const header = 'against,person,task_number,period,ours_seconds,reference_seconds\n';
  const lines = differences.map((difference) =>
    [
      difference.against,
      difference.person,
      difference.taskNumber,
      difference.period,
      difference.ours,
      difference.reference,
    ]
      .map(csvCell)
      .join(','),
  );
  await writeFile(
    join(outDir, 'check-differences.csv'),
    header + lines.map((line) => line + '\n').join(''),
  );
  const names = [...unmatchedNames].map((name) => `- ${name}`).join('\n');
  await writeFile(
    join(outDir, 'check.md'),
    `# Replacing imported time: check\n\n${differences.length} differences (check-differences.csv).\n\n` +
      (unmatchedNames.size > 0
        ? `Names in the exports that match nobody here (or more than one person):\n\n${names}\n`
        : ''),
  );
}

/** Compares and writes check.md and check-differences.csv; returns how many differences. */
export async function checkReimport(options: CheckOptions): Promise<{ differences: number }> {
  const people = await options.db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.companyId, options.companyId));
  const names = new Map(people.map((person) => [person.id, person.name]));
  const byFoldedName = new Map<string, string[]>();
  for (const person of people) {
    const key = foldName(person.name);
    byFoldedName.set(key, [...(byFoldedName.get(key) ?? []), person.id]);
  }
  const unmatchedNames = new Set<string>();
  const byRunrunitName = new Map<string, string[]>();
  const differences = await againstReport(options, names, byRunrunitName);
  for (const file of options.referenceFiles) {
    const people = { byRunrunitName, byFoldedName, names };
    differences.push(...(await againstWorkbook(options, file, people, unmatchedNames)));
  }
  await writeCheck(options.outDir, differences, unmatchedNames);
  return { differences: differences.length };
}
