// What Configurações › Backup and the top bar read about backups (backups design, "Screen" and
// "Alerts"): the settings, destinations and backups as the browser gets them (a destination's
// secret never, only whether one is saved), and the "!" an administrator sees when backups are not
// set up, are late, or failed. Reads only: the changes are the commands of backups.ts and
// backup-runs.ts.
import {
  backupCopies,
  backupDestinations,
  backupRuns,
  canManageBackups,
  companyBackupSettings,
  type Db,
  type Tx,
} from '@rr/db';
import {
  backupErrorCodes,
  backupWeekDays,
  defaultBackupSettings,
  type Actor,
  type BackupDestinationResponse,
  type BackupErrorCode,
  type BackupOverview,
  type BackupProblem,
  type BackupRunResponse,
  type BackupSettingsResponse,
  type BackupWeekDay,
} from '@rr/shared';
import { and, asc, desc, eq, inArray, isNull, ne, notInArray, or } from 'drizzle-orm';

export type BackupSettingsRow = typeof companyBackupSettings.$inferSelect;
export type BackupDestinationRow = typeof backupDestinations.$inferSelect;
export type BackupRunRow = typeof backupRuns.$inferSelect;
export type BackupCopyRow = typeof backupCopies.$inferSelect;

const DAY_MS = 24 * 3_600_000;

/** The days in the schedule's own order, Monday first, so the same days always compare equal. */
export function inWeekOrder(days: readonly BackupWeekDay[]): BackupWeekDay[] {
  return backupWeekDays.filter((day) => days.includes(day));
}

/** `HH:MM`, as the tab and the events say it: PostgreSQL reads a `time` back as `HH:MM:SS`. */
export function clockTimeOf(timeOfDay: string): string {
  return timeOfDay.slice(0, 5);
}

/**
 * The settings run on another backups folder than this server's (ruling R21): the database was
 * restored or copied here, or this server's backups folder was made again or moved (a new id), so
 * backups pause until "Ativar backups neste servidor". `installationId`: this server's
 * (installation-id.ts); null while there is none (a folder the worker has not used yet), which
 * cannot be the one recorded either. Settings that record none yet are nobody's copy.
 */
export function isRestoredCopy(
  settings: Pick<BackupSettingsRow, 'installationId'> | null,
  installationId: string | null,
): boolean {
  if (settings?.installationId == null) return false;
  return settings.installationId !== installationId;
}

/** Backups that count as this server's: all but those found to be another server's (R21). */
function isFromThisServer() {
  return or(isNull(backupRuns.deleteReason), ne(backupRuns.deleteReason, 'not_on_this_server'));
}

/** The company's saved settings, or null when nothing was saved yet. */
export async function readBackupSettingsRow(
  db: Db | Tx,
  companyId: string,
): Promise<BackupSettingsRow | null> {
  const [row] = await db
    .select()
    .from(companyBackupSettings)
    .where(eq(companyBackupSettings.companyId, companyId));
  return row ?? null;
}

/** The settings as the tab shows them: the defaults while nothing was saved. */
export function backupSettingsResponseOf(row: BackupSettingsRow | null): BackupSettingsResponse {
  if (row === null) return { ...defaultBackupSettings, isSaved: false, updatedAt: null };
  return {
    isSaved: true,
    isEnabled: row.isEnabled,
    scheduleWeekDays: inWeekOrder(row.scheduleWeekDays),
    scheduleTimeOfDay: clockTimeOf(row.scheduleTimeOfDay),
    keepBackupCount: row.keepBackupCount,
    includesDatabase: row.includesDatabase,
    includesFiles: row.includesFiles,
    publicKey: row.publicKey,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * A destination as the browser gets it: never the secret, only whether one is saved. The columns
 * of its kind are set (the table's kind check makes sure of it).
 */
export function backupDestinationResponseOf(row: BackupDestinationRow): BackupDestinationResponse {
  const common = {
    id: row.id,
    name: row.name,
    isEnabled: row.isEnabled,
    hasSecret: row.secretEncrypted !== null,
    updatedAt: row.updatedAt.toISOString(),
  };
  if (row.kind === 's3') {
    return {
      kind: 's3',
      ...common,
      s3Endpoint: row.s3Endpoint!,
      s3Region: row.s3Region!,
      s3Bucket: row.s3Bucket!,
      s3Prefix: row.s3Prefix,
      s3AccessKeyId: row.s3AccessKeyId!,
    };
  }
  return {
    kind: 'sftp',
    ...common,
    sftpHost: row.sftpHost!,
    sftpPort: row.sftpPort!,
    sftpUsername: row.sftpUsername!,
    sftpFolder: row.sftpFolder,
    sftpAuthentication: row.sftpAuthentication!,
    sftpHostKeySha256: row.sftpHostKeySha256,
  };
}

/** A stored error code as the screen knows it; one it does not know reads as `unexpected`. */
function errorCodeOf(code: string | null): BackupErrorCode | null {
  if (code === null) return null;
  const known = backupErrorCodes.find((candidate) => candidate === code);
  return known ?? 'unexpected';
}

/** A backup with how each of its copies went. */
export function backupRunResponseOf(run: BackupRunRow, copies: BackupCopyRow[]): BackupRunResponse {
  return {
    id: run.id,
    trigger: run.trigger,
    status: run.status,
    requestedById: run.requestedById,
    createdAt: run.createdAt.toISOString(),
    startedAt: run.startedAt?.toISOString() ?? null,
    finishedAt: run.finishedAt?.toISOString() ?? null,
    includesDatabase: run.includesDatabase,
    includesFiles: run.includesFiles,
    publicKey: run.publicKey,
    fileName: run.fileName,
    sizeBytes: run.sizeBytes,
    sha256: run.sha256,
    errorCode: errorCodeOf(run.errorCode),
    errorMessage: run.errorMessage,
    copies: copies
      .filter((copy) => copy.runId === run.id)
      .map((copy) => ({
        destinationId: copy.destinationId,
        status: copy.status,
        errorCode: errorCodeOf(copy.errorCode),
      })),
  };
}

/** The copies of these backups, by destination. */
async function copiesOfRuns(db: Db | Tx, runIds: string[]): Promise<BackupCopyRow[]> {
  if (runIds.length === 0) return [];
  return db
    .select()
    .from(backupCopies)
    .where(inArray(backupCopies.runId, runIds))
    .orderBy(asc(backupCopies.destinationId));
}

/**
 * Configurações › Backup in one answer. `runs`: the backups whose file is on the server (made,
 * not deleted), newest first; `lastRun`: the newest backup whatever became of it, so the tab can
 * show one waiting or running (never one found to be another server's). `serverSpace` and
 * `progress` are null here, and `canRestore` false: the route reads the backup volume and the
 * configuration and fills them in, since a reader of the database touches neither. `installationId`: this server's, read by the route (isRestoredCopy).
 */
export async function readBackupOverview(
  db: Db | Tx,
  companyId: string,
  installationId: string | null,
): Promise<BackupOverview> {
  const settings = await readBackupSettingsRow(db, companyId);
  const destinations = await db
    .select()
    .from(backupDestinations)
    .where(eq(backupDestinations.companyId, companyId))
    .orderBy(asc(backupDestinations.kind));
  const kept = await db
    .select()
    .from(backupRuns)
    .where(
      and(
        eq(backupRuns.companyId, companyId),
        eq(backupRuns.status, 'succeeded'),
        isNull(backupRuns.deletedAt),
      ),
    )
    .orderBy(desc(backupRuns.createdAt), desc(backupRuns.id));
  const [lastRun] = await db
    .select()
    .from(backupRuns)
    .where(and(eq(backupRuns.companyId, companyId), isFromThisServer()))
    .orderBy(desc(backupRuns.createdAt), desc(backupRuns.id))
    .limit(1);
  const runIds = [...new Set([...kept.map((run) => run.id), ...(lastRun ? [lastRun.id] : [])])];
  const copies = await copiesOfRuns(db, runIds);

  return {
    isRestoredCopy: isRestoredCopy(settings, installationId),
    settings: backupSettingsResponseOf(settings),
    destinations: destinations.map(backupDestinationResponseOf),
    runs: kept.map((run) => backupRunResponseOf(run, copies)),
    lastRun: lastRun ? backupRunResponseOf(lastRun, copies) : null,
    progress: null,
    serverSpace: null,
    canRestore: false,
  };
}

/**
 * How long after a good backup the next one counts as late: the longest wait between two of the
 * schedule's days, plus a day (backups design, "Alerts"). Every day: 48 h; Mondays only: 8 days.
 */
export function overdueAfterMs(days: readonly BackupWeekDay[]): number {
  const dayNumbers = inWeekOrder(days).map((day) => backupWeekDays.indexOf(day));
  let longestGapDays = 0;
  dayNumbers.forEach((day, index) => {
    const nextDay = dayNumbers[(index + 1) % dayNumbers.length]!;
    const gapDays = (nextDay - day + 7) % 7 || 7;
    longestGapDays = Math.max(longestGapDays, gapDays);
  });
  return (longestGapDays + 1) * DAY_MS;
}

/**
 * The top bar's "!" for backups, for administrators only (null for everyone else):
 * - `restored_copy`: the settings were made on another server (isRestoredCopy), whatever else
 *   holds: nothing runs here until an administrator turns backups on for this server;
 * - `not_configured`: nothing saved, no key, or switched off;
 * - `failed`: the last backup to finish failed, or a copy of it failed (not one given up because
 *   the backup was deleted or the destination switched off);
 * - `overdue`: the last good backup (or, before the first one, the last save of the settings) is
 *   older than `overdueAfterMs`. This also catches a worker that stopped altogether.
 */
export async function backupProblemOf(
  db: Db | Tx,
  actor: Actor,
  now: Date,
  installationId: string | null,
): Promise<BackupProblem | null> {
  if (!(await canManageBackups(db, actor))) return null;
  const settings = await readBackupSettingsRow(db, actor.companyId);
  if (isRestoredCopy(settings, installationId)) return 'restored_copy';
  if (settings === null || settings.publicKey === null || !settings.isEnabled) {
    return 'not_configured';
  }

  const [lastFinished] = await db
    .select()
    .from(backupRuns)
    .where(
      and(
        eq(backupRuns.companyId, actor.companyId),
        or(eq(backupRuns.status, 'succeeded'), eq(backupRuns.status, 'failed')),
        isFromThisServer(),
      ),
    )
    .orderBy(desc(backupRuns.finishedAt), desc(backupRuns.id))
    .limit(1);
  if (lastFinished?.status === 'failed') return 'failed';
  if (lastFinished && (await hasFailedCopy(db, lastFinished.id))) return 'failed';

  const lastGoodAt = lastFinished?.finishedAt ?? settings.updatedAt;
  if (now.getTime() - lastGoodAt.getTime() > overdueAfterMs(settings.scheduleWeekDays)) {
    return 'overdue';
  }
  return null;
}

/**
 * Copies given up because the backup was deleted, or the destination switched off, end
 * `failed` but nobody failed: ruling R18 sends no alert for them, and the "!" says nothing.
 */
const GIVEN_UP_CODES: BackupErrorCode[] = ['backup_deleted', 'destination_disabled'];

async function hasFailedCopy(db: Db | Tx, runId: string): Promise<boolean> {
  const [failed] = await db
    .select({ runId: backupCopies.runId })
    .from(backupCopies)
    .where(
      and(
        eq(backupCopies.runId, runId),
        eq(backupCopies.status, 'failed'),
        // A failed copy always has a code (a CHECK in migration 0023).
        notInArray(backupCopies.errorCode, GIVEN_UP_CODES),
      ),
    )
    .limit(1);
  return failed !== undefined;
}
