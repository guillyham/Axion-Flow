// Making one backup the loop claimed (backups design, "Running it (worker)"): the checks before
// anything is written, the file name, the file itself (writeBackupFile), and recording how it
// ended through `finishBackupRun`, with an alert when it failed. A failed backup is not tried again
// by itself: the next scheduled time, or someone asking, makes a new one, so a failing dump never
// runs again and again against the database.
//
// The lease (controller's choice): short, 10 minutes, renewed every minute while the backup goes.
// A big backup then never runs out of it, however long it takes, and a worker that crashed is
// noticed within 10 minutes (another worker, or this one after restarting, marks it failed). A
// generous fixed lease would leave a crashed backup "running", blocking the next ones and the
// backup-now command, for hours.
import { access, mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { backupRuns, companies, lastAppliedMigration, type Db } from '@rr/db';
import { BACKUP_ERROR_MESSAGE_MAX } from '@rr/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import { BackupError, isAbortError } from '@rr/api/src/backups/backup-error.js';
import { writeBackupFile, type BackupParts } from '@rr/api/src/backups/backup-file.js';
import {
  findPgDump,
  lowPriorityPrefix,
  pgDumpRunner,
  type DumpRunner,
} from '@rr/api/src/backups/dump.js';
import { filesArchive } from '@rr/api/src/backups/files-archive.js';
import { errorLogSerializer } from '@rr/api/src/http/log.js';
import type { BackupRunRow } from '@rr/api/src/commands/backup-overview.js';
import {
  finishBackupRun,
  renewBackupRunLease,
  type BackupRunOutcome,
} from '@rr/api/src/commands/backup-runs.js';
import { alertQuietly, runAsSystem, type BackupWork } from './backup-work.js';

export const BACKUP_LEASE_MS = 10 * 60_000;

const GIB = 1024 ** 3;
/** Tries at a free name before giving up: more than anyone makes in one minute. */
const FILE_NAME_TRIES = 100;

/**
 * Makes the claimed backup `run` and records how it ended. Returns the finished row, or null
 * when the backup was no longer running when it ended (its lease ran out and another worker marked
 * it failed); a file it wrote anyway is then removed, since no backup lists it.
 *
 * Recording is tried again a few times while the lease is still renewed. If it still fails (the
 * database is gone), a good file is removed before the error goes up: a file no backup records
 * would stay in the folder forever, outside Manter, taking space. The run then expires as
 * interrupted.
 */
export async function runBackupOnce(
  work: BackupWork,
  run: BackupRunRow,
): Promise<BackupRunRow | null> {
  const lost = new AbortController();
  const signal = AbortSignal.any([work.signal, lost.signal]);
  const lease = keepLease(work, run, lost);
  let finished: BackupRunRow | null;
  let outcome: BackupRunOutcome | undefined;
  try {
    outcome = await makeBackup(work, run, signal);
    finished = await recordOutcome(work, run, outcome);
  } catch (error) {
    if (outcome?.status === 'succeeded') await removeBackupFile(work, outcome.fileName);
    throw error;
  } finally {
    await lease.stop();
  }

  if (finished === null) {
    work.logger.warn('a backup ended after its lease was lost; it was not kept', { runId: run.id });
    if (outcome.status === 'succeeded') await removeBackupFile(work, outcome.fileName);
  } else if (finished.status === 'failed') {
    work.logger.error('backup failed', { runId: run.id, errorCode: finished.errorCode });
    await alertQuietly(work, run.companyId, { kind: 'run_failed', run: finished });
  } else {
    work.logger.info('backup made', {
      runId: run.id,
      fileName: finished.fileName,
      sizeBytes: finished.sizeBytes,
    });
  }
  return finished;
}

/** The file, or how making it failed; never throws. */
async function makeBackup(
  work: BackupWork,
  run: BackupRunRow,
  signal: AbortSignal,
): Promise<BackupRunOutcome> {
  try {
    return { status: 'succeeded', ...(await writeTheFile(work, run, signal)) };
  } catch (error) {
    const failure = failureOf(error);
    if (failure.errorCode === 'unexpected') {
      // Only the log, which the operator reads, gets what happened; the run keeps the code.
      work.logger.error('backup failed unexpectedly', {
        runId: run.id,
        err: errorLogSerializer(error as Error),
      });
    }
    return failure;
  }
}

/**
 * `finishBackupRun`, tried again after each of `finishRetryWaitsMs` when it throws. A commit
 * whose answer was lost is no harm: the same success recorded again returns the run as it is.
 */
async function recordOutcome(
  work: BackupWork,
  run: BackupRunRow,
  outcome: BackupRunOutcome,
): Promise<BackupRunRow | null> {
  for (let retries = 0; ; retries++) {
    try {
      return await runAsSystem(work, run.companyId, finishBackupRun, { id: run.id, outcome });
    } catch (error) {
      const waitMs = work.finishRetryWaitsMs[retries];
      if (waitMs === undefined) throw error;
      work.logger.warn('a backup could not be recorded; trying again', { runId: run.id });
      await delay(waitMs);
    }
  }
}

async function removeBackupFile(work: BackupWork, fileName: string): Promise<void> {
  try {
    await rm(join(work.config.backupsDir, fileName), { force: true });
  } catch (error) {
    work.logger.warn('a backup file no backup records could not be removed', {
      fileName,
      code: (error as NodeJS.ErrnoException).code,
    });
  }
}

/**
 * Renews the backup's lease every `leaseRenewMs` until stopped. When the backup is no longer
 * running (another worker failed it), `lost` aborts, which stops the backup.
 */
function keepLease(
  work: BackupWork,
  run: BackupRunRow,
  lost: AbortController,
): { stop(): Promise<void> } {
  let renewal = Promise.resolve();
  const renew = async () => {
    try {
      const renewed = await runAsSystem(work, run.companyId, renewBackupRunLease, {
        id: run.id,
        leaseUntil: new Date(work.now().getTime() + BACKUP_LEASE_MS),
      });
      if (renewed === null) lost.abort();
    } catch {
      // The database did not answer; the next renewal tries again, well inside the lease.
      work.logger.warn('a backup lease could not be renewed; trying again', { runId: run.id });
    }
  };
  const timer = setInterval(() => {
    renewal = renewal.then(renew);
  }, work.leaseRenewMs);
  return {
    async stop() {
      clearInterval(timer);
      await renewal;
    },
  };
}

/** The checks, then the file: its name, size and SHA-256. Throws a BackupError (or an abort). */
async function writeTheFile(
  work: BackupWork,
  run: BackupRunRow,
  signal: AbortSignal,
): Promise<{ fileName: string; sizeBytes: number; sha256: string }> {
  const folder = work.config.backupsDir;
  await refuseUnlessOneCompany(work.db);
  await mkdir(folder, { recursive: true });
  await refuseUnlessEnoughSpace(work, run.companyId);
  if (run.publicKey === null)
    throw new BackupError('public_key_required', 'No key to encrypt with');

  // The claimed moment: the file's name and the alert's date then agree.
  const startedAt = run.startedAt ?? work.now();
  const timeZone = await companyTimeZone(work.db, run.companyId);
  const fileName = await freeFileName(work.db, folder, backupFileBaseName(startedAt, timeZone));
  const server = await serverVersion(work.db);
  const database = run.includesDatabase ? await databaseDump(work, server.versionNum) : null;
  const parts: BackupParts = {};
  if (database) parts.database = () => database.runner(work.config.databaseUrl, signal);
  if (run.includesFiles) parts.files = () => filesArchive(work.config.filesDir);

  const written = await writeBackupFile({
    folder,
    fileName,
    publicKey: run.publicKey,
    parts,
    manifest: {
      appVersion: work.config.appVersion ?? (await packageVersion()),
      lastMigration: run.includesDatabase ? await lastMigrationOf(work) : null,
      postgresServerVersion: server.version,
      pgDumpVersion: database?.version ?? null,
      createdAt: startedAt.toISOString(),
    },
    signal,
  });
  return { fileName, ...written };
}

/** Review Focus 1: a backup is the whole database, so it refuses when it holds another company. */
async function refuseUnlessOneCompany(db: Db): Promise<void> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(companies);
  if ((row?.count ?? 0) > 1) {
    throw new BackupError(
      'multiple_companies',
      'The database holds more than one company, and a backup is the whole database',
    );
  }
}

/**
 * Review Focus 3: a nearly full volume is refused before anything is written: free space under
 * twice the last good backup's size (1 GiB before the first one).
 */
async function refuseUnlessEnoughSpace(work: BackupWork, companyId: string): Promise<void> {
  const [last] = await work.db
    .select({ sizeBytes: backupRuns.sizeBytes })
    .from(backupRuns)
    .where(and(eq(backupRuns.companyId, companyId), eq(backupRuns.status, 'succeeded')))
    .orderBy(desc(backupRuns.finishedAt), desc(backupRuns.id))
    .limit(1);
  const needed = last?.sizeBytes == null ? GIB : 2 * last.sizeBytes;
  const free = await work.freeBytes(work.config.backupsDir);
  if (free >= needed) return;
  throw new BackupError(
    'not_enough_space',
    `Only ${mebibytes(free)} MiB free on the backup volume; ${mebibytes(needed)} MiB needed`,
  );
}

function mebibytes(bytes: number): number {
  return Math.floor(bytes / 1024 ** 2);
}

async function companyTimeZone(db: Db, companyId: string): Promise<string> {
  const [company] = await db
    .select({ timezone: companies.timezone })
    .from(companies)
    .where(eq(companies.id, companyId));
  return company?.timezone ?? 'UTC';
}

/** `axion-flow-backup-YYYY-MM-DD-HHmm`, the clock in `timeZone` at `at`. */
export function backupFileBaseName(at: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return `axion-flow-backup-${parts.year}-${parts.month}-${parts.day}-${parts.hour}${parts.minute}`;
}

/**
 * `<base>.tar`, or `<base>-2.tar`, `-3`… when that name is taken: a file of that name (or its
 * partial) is in the folder, or a backup, even a deleted one, carries it. Two backups in one
 * minute (Fazer backup agora right after the schedule) then never share a name (ruling R15).
 */
async function freeFileName(db: Db, folder: string, base: string): Promise<string> {
  for (let number = 1; number <= FILE_NAME_TRIES; number++) {
    const name = number === 1 ? `${base}.tar` : `${base}-${number}.tar`;
    const isTaken =
      (await exists(join(folder, name))) ||
      (await exists(join(folder, `${name}.partial`))) ||
      (await isUsedByABackup(db, name));
    if (!isTaken) return name;
  }
  throw new BackupError('write_failed', `No free file name for ${base}`);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function isUsedByABackup(db: Db, fileName: string): Promise<boolean> {
  const [run] = await db
    .select({ id: backupRuns.id })
    .from(backupRuns)
    .where(eq(backupRuns.fileName, fileName))
    .limit(1);
  return run !== undefined;
}

/** The server's `server_version_num` (to choose pg_dump) and its release, for the manifest. */
async function serverVersion(db: Db): Promise<{ versionNum: number; version: string }> {
  const { rows } = await db.execute<{ version_num: string; version: string }>(
    sql`SELECT current_setting('server_version_num') AS version_num,
               current_setting('server_version') AS version`,
  );
  const [row] = rows;
  // "17.12 (Debian 17.12-1.pgdg120+1)" reads as 17.12.
  return { versionNum: Number(row?.version_num), version: String(row?.version).split(' ')[0]! };
}

/** The dump of the database part: the installed pg_dump for this server, at low priority. */
async function databaseDump(
  work: BackupWork,
  serverVersionNum: number,
): Promise<{ runner: DumpRunner; version: string | null }> {
  if (work.dump) return { runner: work.dump, version: null };
  const pg = await findPgDump({
    configuredBinDir: work.config.backupsPgBinDir,
    serverVersionNum,
  });
  const prefix = await lowPriorityPrefix();
  if (prefix.length === 0 && process.platform === 'linux') {
    work.logger.info('pg_dump runs at normal priority: nice and ionice are not installed');
  }
  return { runner: pgDumpRunner(pg.binDir, prefix), version: pg.version };
}

let cachedPackageVersion: string | undefined;

/**
 * The release in the root package.json, for the manifest when the image was built without
 * RR_APP_VERSION (development); "unknown" when it cannot be read.
 */
async function packageVersion(): Promise<string> {
  if (cachedPackageVersion === undefined) {
    try {
      const manifest = await readFile(new URL('../../../package.json', import.meta.url), 'utf8');
      cachedPackageVersion = String((JSON.parse(manifest) as { version?: unknown }).version);
    } catch {
      cachedPackageVersion = 'unknown';
    }
  }
  return cachedPackageVersion;
}

/** The database's newest migration, for the manifest; null (and a log line) when unreadable. */
async function lastMigrationOf(work: BackupWork): Promise<string | null> {
  try {
    return await lastAppliedMigration(work.db);
  } catch (error) {
    work.logger.warn('the last applied migration could not be read for the manifest', {
      err: errorLogSerializer(error as Error),
    });
    return null;
  }
}

/** How a backup that threw ended, as the run records it: a code and a short message. */
function failureOf(error: unknown): Extract<BackupRunOutcome, { status: 'failed' }> {
  if (isAbortError(error)) {
    return {
      status: 'failed',
      errorCode: 'interrupted',
      errorMessage: 'The worker stopped during the backup',
    };
  }
  if (error instanceof BackupError) {
    return {
      status: 'failed',
      errorCode: error.code,
      errorMessage: error.message.slice(0, BACKUP_ERROR_MESSAGE_MAX),
    };
  }
  // Never store a raw error: it could hold a path, an address or worse.
  return {
    status: 'failed',
    errorCode: 'unexpected',
    errorMessage: 'The backup failed unexpectedly',
  };
}
