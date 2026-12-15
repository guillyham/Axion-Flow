// What the command line says about the files of an import: how many came in (or, in a dry run,
// would), and what was left out, by reason. Every run that leaves something out, in the app too,
// also lists it in a `files-left-out-….csv` of its own, next to the saved answers
// (RR_RUNRUNIT_DIR): it names the company's files, so it stays in that private folder.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { customReportCsv } from '../reports/custom-report-export.js';
import {
  LEFT_OUT_REASONS,
  LEFT_OUT_TASK_REASONS,
  type FileTally,
  type ImportFiles,
  type LeftOutFile,
} from './imported-files.js';

const filesOf = (count: number, bytes: number) =>
  `${count} ${count === 1 ? 'file' : 'files'}, ${(bytes / 1_000_000).toFixed(1)} MB`;

/** The lines that sum up the run's files; none when the run had no files to look at. */
export function fileReportLines({ tally, isDryRun }: ImportFiles): string[] {
  if (tally.files === 0 && tally.leftOut.length === 0) return [];
  const lines = [
    `${isDryRun ? 'Would bring in' : 'Brought in'} ${filesOf(tally.files, tally.bytes)}`,
  ];
  for (const [reason, words] of Object.entries(LEFT_OUT_REASONS)) {
    const files = tally.leftOut.filter((left): left is LeftOutFile => left.reason === reason);
    if (files.length === 0) continue;
    const bytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
    lines.push(`Left out ${filesOf(files.length, bytes)}: ${words}`);
  }
  for (const [reason, words] of Object.entries(LEFT_OUT_TASK_REASONS)) {
    const count = tally.leftOut.filter((left) => left.reason === reason).length;
    if (count === 0) continue;
    lines.push(`Left out files of ${count} ${count === 1 ? 'task' : 'tasks'}: ${words}`);
  }
  return lines;
}

function reportRow(left: FileTally['leftOut'][number]): (string | number | null)[] {
  return left.documentId === null
    ? [left.taskId, null, null, null, LEFT_OUT_TASK_REASONS[left.reason]]
    : [left.taskId, left.documentId, left.fileName, left.sizeBytes, LEFT_OUT_REASONS[left.reason]];
}

/** Writes what was left out, one line each, and returns where; null when nothing was. */
export async function writeLeftOutFiles(
  dir: string,
  { tally }: ImportFiles,
  now: Date,
): Promise<string | null> {
  if (tally.leftOut.length === 0) return null;
  const csv = customReportCsv({
    columns: [
      { name: 'task', kind: 'number' },
      { name: 'document', kind: 'number' },
      { name: 'file_name', kind: 'text' },
      { name: 'size_bytes', kind: 'number' },
      { name: 'reason', kind: 'text' },
    ],
    rows: tally.leftOut.map(reportRow),
  });
  const time = now.toISOString().replace(/[-:]|\.\d+/g, '');
  const path = join(dir, `files-left-out-${time}.csv`);
  await writeFile(path, csv);
  return path;
}
