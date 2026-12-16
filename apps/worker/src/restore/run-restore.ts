// Step 4 of Restaurar backup, with the app closed to everyone else. In this order, so that until
// the database's one transaction commits nothing has changed for anybody:
//   1. what is here is backed up (unless there is nothing, or nothing will be erased);
//   2. the backup's attachments are added beside those in use;
//   3. the database is replaced, whole or not at all (restore/replace-database.ts);
//   4. settle-restore.ts makes the restored database right for now.
// Up to 3 a failure undoes what was added and the app opens as it was. From there on there is no
// way back but forward: 4 is tried again, also by the next start of the program.
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { backupRuns } from '@rr/db';
import type { RestoreFailureCode, RestoreStage } from '@rr/shared';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { readBackupProgress } from '@rr/api/src/backups/backup-progress.js';
import { backupRunResponseOf, type BackupRunRow } from '@rr/api/src/commands/backup-overview.js';
import { claimSafetyBackup } from '@rr/api/src/commands/backup-runs.js';
import { backupLayoutOf, openPart } from '@rr/api/src/restore/backup-reader.js';
import { readGrants } from '@rr/api/src/restore/database-grants.js';
import { replaceDatabase } from '@rr/api/src/restore/replace-database.js';
import { removeFiles, restoreFiles } from '@rr/api/src/restore/restore-files.js';
import { uploadPathOf, type RestoreRun } from '@rr/api/src/restore/restore-state.js';
import { BACKUP_LEASE_MS, runBackupOnce } from '../backup-run.js';
import { backupWorkOf, runAsSystem } from '../backup-work.js';
import { toolsFor, type FileKeys } from './check-backup.js';
import type { RestoreDeps } from './restore-deps.js';

/** Where the run says how far it is, and keeps what the next start would need. */
export type RestoreProgress = {
  stage(stage: RestoreStage): Promise<void>;
  percent(percent: number | null): void;
  save(changes: Partial<RestoreRun>): Promise<void>;
  safetyBackup(fileName: string): Promise<void>;
};

export class RestoreFailure extends Error {
  readonly code: RestoreFailureCode;

  constructor(code: RestoreFailureCode, options: { cause: unknown }) {
    super(`The restore stopped (${code})`, options);
    this.name = 'RestoreFailure';
    this.code = code;
  }
}

async function orFailAs<T>(code: RestoreFailureCode, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (cause) {
    throw new RestoreFailure(code, { cause });
  }
}

/** Stages 1 to 3. Resolves once the backup's data is in place; a failure has changed nothing. */
export async function replaceEverything(
  deps: RestoreDeps,
  run: RestoreRun,
  fileKeys: FileKeys,
  progress: RestoreProgress,
  makesSafetyBackup: boolean,
): Promise<void> {
  const upload = uploadPathOf(deps.config.backupsDir);
  const { manifest, parts } = await orFailAs('files_failed', () => backupLayoutOf(upload));
  /** A part's plaintext; reading all of it takes the bar to `share` percent. */
  const opened = async (name: string, share: number) => {
    const part = parts.find((candidate) => candidate.name === name)!;
    let read = 0;
    const onBytes = (count: number) => {
      read += count;
      progress.percent(Math.floor((read / part.sizeBytes) * share));
    };
    return await openPart(upload, part, fileKeys.get(name)!, onBytes, deps.signal);
  };

  if (makesSafetyBackup) {
    await progress.stage('safety_backup');
    await orFailAs('safety_backup_failed', () =>
      backUpWhatIsHere(deps, run, manifest.publicKey, progress),
    );
  }

  let added: string[] = [];
  if (run.includesFiles) {
    await progress.stage('files');
    const restored = await orFailAs('files_failed', async () =>
      restoreFiles(await opened('files.tar.gz.age', 100), deps.config.filesDir),
    );
    added = restored.added;
  }
  if (!run.includesDatabase) return;

  await progress.stage('database');
  try {
    await orFailAs('database_failed', async () => {
      const grantsSql = await readGrants(deps.db);
      await progress.save({ grantsSql, keptRuns: await backupsHere(deps, run) });
      await replaceDatabase({
        // The rows go in as they are read; after the last one the indexes are still to be made.
        dump: await opened('database.dump.age', 80),
        databaseUrl: deps.config.databaseUrl,
        binDir: await toolsFor(deps, manifest),
        grantsSql,
        beforeCommit: (transactionId) => progress.save({ transactionId }),
        signal: deps.signal,
      });
    });
  } catch (error) {
    await removeFiles(deps.config.filesDir, added);
    throw error;
  }
}

/** An ordinary backup, listed with the others, that opens with the key the person has just used. */
async function backUpWhatIsHere(
  deps: RestoreDeps,
  run: RestoreRun,
  publicKey: string,
  progress: RestoreProgress,
): Promise<void> {
  const { companyId } = run.startedBy;
  const work = backupWorkOf({
    db: deps.db,
    config: deps.config,
    signal: deps.signal,
    logger: deps.logger,
    now: deps.now,
    freeBytes: deps.freeBytes,
    // Whoever restores is looking at the screen.
    sendAlert: async () => {},
  });
  const claimed = await runAsSystem(work, companyId, claimSafetyBackup, {
    companyId,
    publicKey,
    leaseUntil: new Date(deps.now().getTime() + BACKUP_LEASE_MS),
  });
  const kept = (await backupsHere(deps, run)).map((row) => backupRunResponseOf(row, []));
  const going = backupRunResponseOf(claimed, []);
  const timer = setInterval(() => {
    readBackupProgress(deps.db, companyId, deps.config.backupsDir, going, kept).then(
      (read) => progress.percent(read?.percent ?? null),
      () => undefined,
    );
  }, 2000);
  try {
    const made = await runBackupOnce(work, claimed);
    if (made?.status !== 'succeeded')
      throw new Error(`The safety backup was not made (${made?.errorCode ?? 'lost'})`);
    await progress.safetyBackup(made.fileName!);
  } finally {
    clearInterval(timer);
  }
}

/** The backups listed here whose file is here too, newest first. */
async function backupsHere(deps: RestoreDeps, run: RestoreRun): Promise<BackupRunRow[]> {
  const listed = await deps.db
    .select()
    .from(backupRuns)
    .where(
      and(
        eq(backupRuns.companyId, run.startedBy.companyId),
        eq(backupRuns.status, 'succeeded'),
        isNull(backupRuns.deletedAt),
        isNotNull(backupRuns.fileName),
      ),
    );
  listed.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const here: BackupRunRow[] = [];
  for (const row of listed) {
    const info = await stat(join(deps.config.backupsDir, row.fileName!)).catch(() => null);
    if (info?.size === row.sizeBytes) here.push(row);
  }
  return here;
}
