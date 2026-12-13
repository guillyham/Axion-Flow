// The worker's backup loop (backups design, "Running it (worker)"), beside the outbox like the
// webhook lanes: every few seconds it looks for work, does it outside any transaction, and records
// each step through the backup commands. A pass, for each company with backup settings:
//   1. marks failed the backups whose lease ran out (their worker stopped), with an alert;
//   2. on the loop's first pass, or after step 1 failed one, removes the partial files left behind
//      (Review Focus 2) — only while no backup is running anywhere;
//   3. claims the next backup (one asked for by hand, or the newest scheduled time not yet run)
//      and makes it (backup-run.ts);
//   4. makes one attempt at each copy that is due (backup-copies.ts);
//   5. keeps only the newest Manter backups;
// and then removes the files of deleted backups (Excluir, or step 5).
//
// Before all that, the pass makes sure the backups folder has its id (`.installation-id`, ruling
// R21). Settings that record another server's id are a database restored or copied here: for
// them the pass only ends expired backups, quietly (no alert: those were the other server's), and
// starts, copies and prunes nothing, so a copy never writes into the first server's destinations,
// until an administrator presses "Ativar backups neste servidor".
//
// One backup at a time across every worker (the claim's locks and the unique index), so a backup
// never competes with another for the small server. The work is streams and child processes
// throughout, so the worker's other loops keep their turns while a backup runs.
import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { backupRuns, companies, companyBackupSettings } from '@rr/db';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { removePartialFiles } from '@rr/api/src/backups/backup-file.js';
import { ensureInstallationId } from '@rr/api/src/backups/installation-id.js';
import { isRestoredCopy } from '@rr/api/src/commands/backup-overview.js';
import {
  claimBackupRun,
  failExpiredBackupRuns,
  pruneBackups,
} from '@rr/api/src/commands/backup-runs.js';
import { errorLogSerializer } from '@rr/api/src/http/log.js';
import { latestScheduledSlot } from './backup-schedule.js';
import { copyDueBackups } from './backup-copies.js';
import { BACKUP_LEASE_MS, runBackupOnce } from './backup-run.js';
import {
  alertQuietly,
  backupWorkOf,
  runAsSystem,
  type BackupLoopOptions,
  type BackupWork,
} from './backup-work.js';

export type { BackupLoopOptions } from './backup-work.js';

/** How soon a backup asked for by hand starts, and how late a scheduled one may. */
const POLL_MS = 15_000;

/** Runs passes until `signal` stops it; a pass that fails is logged and the next one tries again. */
export async function runBackups(options: BackupLoopOptions): Promise<void> {
  const pollMs = options.pollMs ?? POLL_MS;
  let isFirstPass = true;
  while (!options.signal.aborted) {
    try {
      await runBackupPass(options, { isFirstPass });
      isFirstPass = false;
    } catch (error) {
      options.logger.error('backups unavailable; retrying', {
        err: errorLogSerializer(error as Error),
      });
    }
    await delay(pollMs, undefined, { signal: options.signal }).catch(() => {});
  }
}

type CompanySchedule = {
  companyId: string;
  /** The server the settings run on; null until recorded (backup-runs.ts, `claimBackupRun`). */
  installationId: string | null;
  timeZone: string;
  scheduleWeekDays: (typeof companyBackupSettings.$inferSelect)['scheduleWeekDays'];
  scheduleTimeOfDay: string;
  keepBackupCount: number;
};

/** One pass of the loop (see the top of this file). */
export async function runBackupPass(
  options: BackupLoopOptions,
  state: { isFirstPass: boolean },
): Promise<void> {
  const work = backupWorkOf(options);
  const installationId = await ensureInstallationId(work.config.backupsDir);
  const schedules = await companySchedules(work);
  // Rows of another folder's backups may name this folder's own files: none is removed for them.
  const isAnyPaused = schedules.some((schedule) => isRestoredCopy(schedule, installationId));
  let hasExpired = false;
  for (const schedule of schedules) {
    const isPaused = isRestoredCopy(schedule, installationId);
    if (await failExpiredRuns(work, schedule.companyId, { alert: !isPaused })) hasExpired = true;
  }
  if (state.isFirstPass || hasExpired) await removePartialFilesWhenIdle(work);

  for (const schedule of schedules) {
    if (work.signal.aborted) return;
    if (isRestoredCopy(schedule, installationId)) {
      if (state.isFirstPass) {
        work.logger.warn('backups paused: the database or the backups folder came from elsewhere', {
          companyId: schedule.companyId,
        });
      }
      continue;
    }
    await backUpWhenDue(work, schedule, installationId);
    await copyDueBackups(work, schedule.companyId, installationId);
    await runAsSystem(work, schedule.companyId, pruneBackups, {
      companyId: schedule.companyId,
      keep: schedule.keepBackupCount,
    });
  }
  if (!isAnyPaused) await removeDeletedBackupFiles(work);
}

async function companySchedules(work: BackupWork): Promise<CompanySchedule[]> {
  return work.db
    .select({
      companyId: companyBackupSettings.companyId,
      installationId: companyBackupSettings.installationId,
      timeZone: companies.timezone,
      scheduleWeekDays: companyBackupSettings.scheduleWeekDays,
      scheduleTimeOfDay: companyBackupSettings.scheduleTimeOfDay,
      keepBackupCount: companyBackupSettings.keepBackupCount,
    })
    .from(companyBackupSettings)
    .innerJoin(companies, eq(companies.id, companyBackupSettings.companyId))
    .orderBy(asc(companyBackupSettings.companyId));
}

/**
 * Marks failed the company's backups whose worker stopped; true when there was one. `alert`:
 * false on a restored copy, where the backup was the other server's and nobody here failed.
 */
async function failExpiredRuns(
  work: BackupWork,
  companyId: string,
  options: { alert: boolean },
): Promise<boolean> {
  // One instant for both: the lease compared with it is the moment the failure records.
  const now = work.now();
  const expired = await runAsSystem(work, companyId, failExpiredBackupRuns, { now }, now);
  for (const run of expired) {
    if (!options.alert) {
      work.logger.info('a backup of the server this database came from ended', { runId: run.id });
      continue;
    }
    work.logger.error('backup interrupted: its worker stopped', { runId: run.id });
    await alertQuietly(work, companyId, { kind: 'run_failed', run });
  }
  return expired.length > 0;
}

/**
 * Removes the `*.partial` files of the backups folder, unless a backup is running: those would be
 * its files, being written by another worker. Every company's settings row is locked meanwhile,
 * as a claim locks it first, so no backup can start between the look and the removal.
 */
async function removePartialFilesWhenIdle(work: BackupWork): Promise<void> {
  await work.db.transaction(async (tx) => {
    await tx
      .select({ companyId: companyBackupSettings.companyId })
      .from(companyBackupSettings)
      .orderBy(asc(companyBackupSettings.companyId))
      .for('update');
    const [running] = await tx
      .select({ id: backupRuns.id })
      .from(backupRuns)
      .where(eq(backupRuns.status, 'running'))
      .limit(1);
    if (running === undefined) await removePartialFiles(work.config.backupsDir);
  });
}

/** Claims the company's next backup, if one is due, and makes it. */
async function backUpWhenDue(
  work: BackupWork,
  schedule: CompanySchedule,
  installationId: string,
): Promise<void> {
  const now = work.now();
  const slot = latestScheduledSlot(
    schedule.scheduleWeekDays,
    schedule.scheduleTimeOfDay,
    schedule.timeZone,
    now,
  );
  const run = await runAsSystem(
    work,
    schedule.companyId,
    claimBackupRun,
    {
      companyId: schedule.companyId,
      installationId,
      ...(slot === null ? {} : { scheduledSlotAt: slot }),
      leaseUntil: new Date(now.getTime() + BACKUP_LEASE_MS),
    },
    now,
  );
  if (run) await runBackupOnce(work, run);
}

/**
 * Removes the files of deleted backups still in the folder (the delete commands only mark them;
 * files go after commit). A name a kept backup also carries is never removed, nor a file whose
 * size is not the deleted backup's, nor one for a backup found to be another server's
 * (`not_on_this_server`, ruling R21): those may be this server's own backups of the same name.
 * Not run at all while any settings are paused (the pass above).
 */
async function removeDeletedBackupFiles(work: BackupWork): Promise<void> {
  const folder = work.config.backupsDir;
  let names: string[];
  try {
    names = (await readdir(folder)).filter((name) => name.endsWith('.tar'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  if (names.length === 0) return;
  const named = await work.db
    .select({
      fileName: backupRuns.fileName,
      sizeBytes: backupRuns.sizeBytes,
      deletedAt: backupRuns.deletedAt,
      deleteReason: backupRuns.deleteReason,
    })
    .from(backupRuns)
    .where(and(inArray(backupRuns.fileName, names), isNotNull(backupRuns.fileName)));
  const kept = new Set(named.filter((run) => run.deletedAt === null).map((run) => run.fileName));
  const deleted = named.filter(
    (run) =>
      run.deletedAt !== null &&
      run.deleteReason !== 'not_on_this_server' &&
      !kept.has(run.fileName),
  );
  for (const { fileName, sizeBytes } of deleted) {
    const info = await lstat(join(folder, fileName!)).catch(() => null);
    if (!info?.isFile() || info.size !== sizeBytes) continue;
    try {
      await rm(join(folder, fileName!), { force: true });
      work.logger.info('deleted backup file removed', { fileName });
    } catch (error) {
      // On Windows a file still being copied cannot go yet; the next pass tries again.
      work.logger.warn('a deleted backup file could not be removed yet', {
        fileName,
        code: (error as NodeJS.ErrnoException).code,
      });
    }
  }
}
