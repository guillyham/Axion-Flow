// How far the backup being made has got, for the bar in Configurações › Backup (owner, 2026-12-16:
// nine minutes with nothing moving looked stuck). Read from the backups folder alone: while a
// backup is made its parts grow there under temporary names (backup-file.ts), so the worker and
// the database need nothing more for it.
//
// How big each part will be is an estimate until it is written: the database as in the last backup
// kept here, the files as the attachments add up. A part already written counts as its own size.
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { attachments, type Db } from '@rr/db';
import type { BackupProgress, BackupRunResponse } from '@rr/shared';
import { eq, sql } from 'drizzle-orm';
import { PARTIAL, type BackupManifest, type BackupPartName } from './backup-format.js';

const DATABASE_PART: BackupPartName = 'database.dump.age';
const FILES_PART: BackupPartName = 'files.tar.gz.age';

/**
 * What a byte of each stage costs in time against one of the attachments, so the bar moves evenly:
 * dumping the database took twice as long per byte on the owner's server (2026-12-16: 387 MB in
 * 190 s, 1.4 GB of files in 300 s), and joining the parts a fifth.
 */
const COST = { database: 2, files: 1, joining: 0.2 };

/** The manifest comes first in a backup and is far smaller than this. */
const MANIFEST_READ_BYTES = 64 * 1024;
const TAR_HEADER_BYTES = 512;

type Sizes = { database: number | null; files: number | null; joined: number | null };

/** The sizes of the parts written so far; null for one not started. */
async function writtenSizes(backupsDir: string): Promise<Sizes> {
  const names = await readdir(backupsDir).catch(() => []);
  const sizeOf = async (ending: string): Promise<number | null> => {
    const name = names.find((each) => each.endsWith(ending));
    if (name === undefined) return null;
    // Gone since the folder was read: the backup has just ended.
    const info = await stat(join(backupsDir, name)).catch(() => null);
    return info?.size ?? null;
  };
  return {
    database: await sizeOf(`.${DATABASE_PART}${PARTIAL}`),
    files: await sizeOf(`.${FILES_PART}${PARTIAL}`),
    joined: await sizeOf(`.tar${PARTIAL}`),
  };
}

/** The manifest of a finished backup, its tar's first entry; null when it cannot be read. */
async function readManifest(path: string): Promise<BackupManifest | null> {
  const file = await open(path, 'r').catch(() => null);
  if (file === null) return null;
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(MANIFEST_READ_BYTES), 0);
    const name = buffer.toString('utf8', 0, 100).replace(/\0.*$/s, '');
    const size = Number.parseInt(buffer.toString('utf8', 124, 136), 8);
    const end = TAR_HEADER_BYTES + size;
    if (name !== 'manifest.json' || !(end <= bytesRead)) return null;
    return JSON.parse(buffer.toString('utf8', TAR_HEADER_BYTES, end)) as BackupManifest;
  } catch {
    return null;
  } finally {
    await file.close();
  }
}

/** The database part's size in the newest backup kept here that has one. */
async function lastDatabaseSize(
  backupsDir: string,
  kept: readonly BackupRunResponse[],
): Promise<number | null> {
  const last = kept.find((run) => run.includesDatabase && run.fileName !== null);
  if (!last) return null;
  const manifest = await readManifest(join(backupsDir, last.fileName!));
  return manifest?.parts.find((part) => part.name === DATABASE_PART)?.sizeBytes ?? null;
}

/** What the attachments add up to, a file used by several of them counted once. */
async function attachmentsSize(db: Db, companyId: string): Promise<number> {
  const files = db
    .selectDistinctOn([attachments.fileKey], { sizeBytes: attachments.sizeBytes })
    .from(attachments)
    .where(eq(attachments.companyId, companyId))
    .orderBy(attachments.fileKey)
    .as('files');
  const [row] = await db
    .select({ bytes: sql<string>`coalesce(sum(${files.sizeBytes}), 0)` })
    .from(files);
  return Number(row?.bytes ?? 0);
}

/**
 * The stage `run` is at, and how much of the whole is done. `percent` is null while the database's
 * size is anyone's guess: the first backup, until its database part is written.
 */
export async function readBackupProgress(
  db: Db,
  companyId: string,
  backupsDir: string,
  run: BackupRunResponse,
  kept: readonly BackupRunResponse[],
): Promise<BackupProgress | null> {
  if (run.status !== 'running') return null;
  const written = await writtenSizes(backupsDir);
  const stages: BackupProgress['stage'][] = [];
  if (run.includesDatabase) stages.push('database');
  if (run.includesFiles) stages.push('files');
  stages.push('joining');

  let stage = stages[0]!;
  if (written.files !== null) stage = 'files';
  if (written.joined !== null) stage = 'joining';

  /** A part's size once written, else its estimate, never less than what is there already. */
  const expectedSize = (part: 'database' | 'files', estimate: number | null): number | null => {
    if (!stages.includes(part)) return 0;
    const bytes = written[part];
    if (bytes !== null && stages.indexOf(stage) > stages.indexOf(part)) return bytes;
    return estimate === null ? null : Math.max(estimate, bytes ?? 0);
  };
  const needsDatabaseEstimate = stage === 'database';
  const needsFilesEstimate = run.includesFiles && stage !== 'joining';
  const database = expectedSize(
    'database',
    needsDatabaseEstimate ? await lastDatabaseSize(backupsDir, kept) : 0,
  );
  const files = expectedSize(
    'files',
    needsFilesEstimate ? await attachmentsSize(db, companyId) : 0,
  )!;

  const joined = database === null ? null : database + files;
  const writtenBytes =
    { database: written.database, files: written.files, joining: written.joined }[stage] ?? 0;
  const expectedBytes = { database, files, joining: joined }[stage];
  return {
    stage,
    stageNumber: stages.indexOf(stage) + 1,
    stageCount: stages.length,
    writtenBytes,
    expectedBytes,
    percent: database === null ? null : percentDone(written, { database, files }),
  };
}

/** 0 to 99: only the backup's own record says it is done. */
function percentDone(written: Sizes, expected: { database: number; files: number }): number {
  const cost = (database: number, files: number, joined: number) =>
    database * COST.database + files * COST.files + joined * COST.joining;
  const whole = cost(expected.database, expected.files, expected.database + expected.files);
  if (whole === 0) return 0;
  const done = cost(written.database ?? 0, written.files ?? 0, written.joined ?? 0);
  return Math.min(99, Math.floor((done / whole) * 100));
}
