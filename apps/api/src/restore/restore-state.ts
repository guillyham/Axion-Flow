// Where a restore is, in a file of the backups folder (`restore/state.json`): the database is the
// very thing being replaced, and a restart must not lose it. The restore program writes it; the
// api and the worker read it to know whether the app is closed. No key is ever in it.
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RestoreStateResponse } from '@rr/shared';
import type { BackupRunRow } from '../commands/backup-overview.js';

export type RestoringPerson = { id: string; name: string; companyId: string };

/** What the running restore needs to go on, or to give up, after its program was stopped. */
export type RestoreRun = {
  startedAt: string;
  startedBy: RestoringPerson;
  /** SHA-256 of the token its browser follows it with; the token is never stored. */
  tokenHash: string;
  includesDatabase: boolean;
  includesFiles: boolean;
  /** The grants to give back (database-grants.ts); null until read. */
  grantsSql: string | null;
  /** The backups whose files are here, the safety backup among them. */
  keptRuns: BackupRunRow[];
  /** The transaction replacing the database, once everything in it was ready to commit. */
  transactionId: string | null;
};

export type StoredRestore = {
  state: RestoreStateResponse;
  /** Whether the app is closed to everyone but the one restoring. */
  isClosed: boolean;
  run: RestoreRun | null;
};

const folderOf = (backupsDir: string) => join(backupsDir, 'restore');
const statePathOf = (backupsDir: string) => join(folderOf(backupsDir), 'state.json');
export const uploadPathOf = (backupsDir: string) => join(folderOf(backupsDir), 'upload.tar');

const DATES = new Set([
  'createdAt',
  'updatedAt',
  'startedAt',
  'finishedAt',
  'leaseUntil',
  'deletedAt',
]);

/** The kept backups' times as the database gives them. */
function withDates(run: BackupRunRow): BackupRunRow {
  const entries = Object.entries(run).map(([name, value]) =>
    DATES.has(name) && typeof value === 'string' ? [name, new Date(value)] : [name, value],
  );
  return Object.fromEntries(entries) as BackupRunRow;
}

/** The stored restore; null when none was begun. */
export async function readStoredRestore(backupsDir: string): Promise<StoredRestore | null> {
  let text: string;
  try {
    text = await readFile(statePathOf(backupsDir), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const stored = JSON.parse(text) as StoredRestore;
  if (stored.run) stored.run.keptRuns = stored.run.keptRuns.map(withDates);
  return stored;
}

/** Written whole under another name and renamed, so nobody ever reads half of it. */
export async function storeRestore(
  backupsDir: string,
  stored: StoredRestore | null,
): Promise<void> {
  await mkdir(folderOf(backupsDir), { recursive: true });
  const path = statePathOf(backupsDir);
  if (stored === null) return await rm(path, { force: true });
  await writeFile(`${path}.new`, JSON.stringify(stored), { mode: 0o600, flush: true });
  await rename(`${path}.new`, path);
  await flushFolder(folderOf(backupsDir));
}

/** The rename itself on the disk, so a power cut right after does not bring the old one back. */
async function flushFolder(path: string): Promise<void> {
  // Windows (development) opens no folder.
  const folder = await open(path, 'r').catch(() => null);
  await folder?.sync().catch(() => undefined);
  await folder?.close();
}

/** Puts a file nobody can read out of the way, so the program can start; null when it is fine. */
export async function setAsideUnreadable(backupsDir: string): Promise<string | null> {
  try {
    await readStoredRestore(backupsDir);
    return null;
  } catch {
    const aside = `${statePathOf(backupsDir)}.unreadable`;
    await rename(statePathOf(backupsDir), aside);
    return aside;
  }
}

export async function removeUpload(backupsDir: string): Promise<void> {
  await rm(uploadPathOf(backupsDir), { force: true });
}

/** Whether a restore keeps the app closed now. A file nobody can read closes nothing. */
export async function isAppClosed(backupsDir: string): Promise<boolean> {
  const stored = await readStoredRestore(backupsDir).catch(() => null);
  return stored?.isClosed === true;
}
