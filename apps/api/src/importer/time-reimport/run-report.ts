// The report `pnpm time:reimport` writes for the owner (design: time reimport, section 5): hours
// per person and month now, after and in Runrun.it, and every line not written as Runrun.it has
// it. It names people, so it goes only to the `--out` folder, never into the repository.
import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findingKinds, type Finding } from './reconcile.js';

/** Seconds of one person in one month. */
export type MonthTotals = { now: number; after: number; runrunit: number };

/** Totals by person key (our user id, or `runrunit:<id>` for people not matched) and month. */
export type Totals = Map<string, Map<string, MonthTotals>>;

export function addSeconds(
  totals: Totals,
  person: string,
  month: string,
  field: keyof MonthTotals,
  seconds: number,
): void {
  let months = totals.get(person);
  if (!months) {
    months = new Map();
    totals.set(person, months);
  }
  const cell = months.get(month) ?? { now: 0, after: 0, runrunit: 0 };
  cell[field] += seconds;
  months.set(month, cell);
}

/** How far "after" ends from Runrun.it, all people and months together, in seconds. */
export function totalDifference(totals: Totals): number {
  let difference = 0;
  for (const months of totals.values()) {
    for (const cell of months.values()) difference += Math.abs(cell.after - cell.runrunit);
  }
  return difference;
}

const csvCell = (value: string | number | undefined) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const csvLine = (values: (string | number | undefined)[]) => values.map(csvCell).join(',') + '\n';
const hours = (seconds: number) => (seconds / 3600).toFixed(2);

export const FINDINGS_FILE = 'findings.csv';

/** Starts the findings file; `appendFindings` adds each batch's. */
export async function startFindings(outDir: string): Promise<void> {
  await writeFile(
    join(outDir, FINDINGS_FILE),
    csvLine(['kind', 'runrunit_task_id', 'runrunit_user_id', 'day', 'seconds', 'detail']),
  );
}

export async function appendFindings(outDir: string, findings: Finding[]): Promise<void> {
  if (findings.length === 0) return;
  const lines = findings.map((finding) =>
    csvLine([
      finding.kind,
      finding.runrunitTaskId,
      finding.runrunitUserId,
      finding.day,
      finding.seconds,
      finding.detail,
    ]),
  );
  await appendFile(join(outDir, FINDINGS_FILE), lines.join(''));
}

export type ReportData = {
  from: string;
  apply: boolean;
  totals: Totals;
  names: ReadonlyMap<string, string>;
  findingCounts: Record<Finding['kind'], number>;
  counts: { tasks: number; removedEntries: number; addedEntries: number; emptiedTasks: number };
  native: { person: string; taskNumber: number; day: string; source: string; seconds: number }[];
};

function personName(key: string, names: ReadonlyMap<string, string>): string {
  return names.get(key) ?? `${key} (not matched)`;
}

/** months.csv: one line per month, everybody together. */
function monthsCsv(totals: Totals): string {
  const byMonth = new Map<string, MonthTotals>();
  for (const months of totals.values()) {
    for (const [month, cell] of months) {
      const sum = byMonth.get(month) ?? { now: 0, after: 0, runrunit: 0 };
      byMonth.set(month, {
        now: sum.now + cell.now,
        after: sum.after + cell.after,
        runrunit: sum.runrunit + cell.runrunit,
      });
    }
  }
  const lines = [...byMonth].sort(([a], [b]) => a.localeCompare(b));
  return (
    csvLine([
      'month',
      'imported_now_seconds',
      'imported_after_seconds',
      'runrunit_seconds',
      'difference_seconds',
    ]) +
    lines
      .map(([month, cell]) =>
        csvLine([month, cell.now, cell.after, cell.runrunit, cell.after - cell.runrunit]),
      )
      .join('')
  );
}

/** people.csv: one line per person and month. */
function peopleCsv(data: ReportData): string {
  const lines: string[] = [];
  for (const [person, months] of data.totals) {
    for (const [month, cell] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(
        csvLine([
          personName(person, data.names),
          month,
          cell.now,
          cell.after,
          cell.runrunit,
          cell.after - cell.runrunit,
        ]),
      );
    }
  }
  return (
    csvLine([
      'person',
      'month',
      'imported_now_seconds',
      'imported_after_seconds',
      'runrunit_seconds',
      'difference_seconds',
    ]) + lines.sort().join('')
  );
}

function nativeCsv(data: ReportData): string {
  return (
    csvLine(['person', 'task_number', 'day', 'source', 'seconds']) +
    data.native
      .map((row) => csvLine([row.person, row.taskNumber, row.day, row.source, row.seconds]))
      .join('')
  );
}

function summaryMarkdown(data: ReportData): string {
  let now = 0;
  let after = 0;
  let runrunit = 0;
  for (const months of data.totals.values()) {
    for (const cell of months.values()) {
      now += cell.now;
      after += cell.after;
      runrunit += cell.runrunit;
    }
  }
  const findings = findingKinds
    .map((kind) => `| ${kind} | ${data.findingCounts[kind]} |`)
    .join('\n');
  return `# Replacing imported time: ${data.apply ? 'applied' : 'dry run'}

From ${data.from} to 2026-12-07. Hours of imported time on those days:

| | Hours |
| --- | --- |
| Imported now | ${hours(now)} |
| Imported after | ${hours(after)} |
| Runrun.it | ${hours(runrunit)} |
| Difference after (all people and months, absolute) | ${hours(totalDifference(data.totals))} |

Tasks in scope: ${data.counts.tasks}. Entries removed: ${data.counts.removedEntries}; added:
${data.counts.addedEntries}. Tasks left with no imported time: ${data.counts.emptiedTasks}
(emptied-tasks.csv).

What was not written as Runrun.it has it (findings.csv):

| Kind | Lines |
| --- | --- |
${findings}

Time registered in Axion Flow on days up to 2026-12-07, never touched:
${data.native.length} lines (native-before-cutoff.csv).

Per month: months.csv. Per person and month: people.csv.
`;
}

/** Writes report.md, months.csv, people.csv and native-before-cutoff.csv to `outDir`. */
export async function writeReport(outDir: string, data: ReportData): Promise<void> {
  await writeFile(join(outDir, 'months.csv'), monthsCsv(data.totals));
  await writeFile(join(outDir, 'people.csv'), peopleCsv(data));
  await writeFile(join(outDir, 'native-before-cutoff.csv'), nativeCsv(data));
  await writeFile(join(outDir, 'report.md'), summaryMarkdown(data));
}

export async function writeEmptiedTasks(
  outDir: string,
  rows: { runrunitTaskId: number; seconds: number }[],
): Promise<void> {
  await writeFile(
    join(outDir, 'emptied-tasks.csv'),
    csvLine(['runrunit_task_id', 'imported_seconds_removed']) +
      rows.map((row) => csvLine([row.runrunitTaskId, row.seconds])).join(''),
  );
}
