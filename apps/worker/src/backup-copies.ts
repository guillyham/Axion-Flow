// Copying each finished backup to the company's destinations (backups design, "Running it
// (worker)"): every copy waiting and due gets one attempt per pass. A failed attempt waits 1
// minute, then 10, before the next; after the third the copy is given up and the administrators
// get one e-mail. The backup itself stays good on the server either way.
//
// A copy's attempt is held for the worker making it (`claimBackupCopy`), so two workers never
// upload the same file at once. A backup deleted meanwhile (Excluir, or Manter) has its copies
// given up by that command: the attempt in flight then ends quietly, with no alert. A destination
// switched off after the backup gives up its waiting copies too (`destination_disabled`, ruling
// R18), also with no alert: someone chose it. A worker stopped mid-copy does not use up an attempt
// (`interrupted`): the copy is due again at once, so a restart never gives a copy up.
import { join } from 'node:path';
import { backupCopies, backupDestinations, backupRuns } from '@rr/db';
import { BACKUP_ERROR_MESSAGE_MAX } from '@rr/shared';
import { and, asc, eq, isNull, lte } from 'drizzle-orm';
import { BackupError, isAbortError } from '@rr/api/src/backups/backup-error.js';
import { DEFAULT_DESTINATION_DEADLINES } from '@rr/api/src/backups/destination-common.js';
import type { BackupDestinationRow } from '@rr/api/src/commands/backup-overview.js';
import {
  claimBackupCopy,
  finishBackupCopy,
  type BackupCopyOutcome,
} from '@rr/api/src/commands/backup-runs.js';
import { alertQuietly, runAsSystem, type BackupWork } from './backup-work.js';

/** The waits after the first and the second failed attempt; the third is the last. */
export const COPY_RETRY_WAITS_MS = [60_000, 10 * 60_000];
/**
 * How long an attempt is held for its worker: past the upload's own deadline, so the copy is due
 * again only once that worker has surely stopped.
 */
const COPY_HOLD_MS = DEFAULT_DESTINATION_DEADLINES.uploadMs + 10 * 60_000;
/** Copies tried in one pass; the rest wait for the next. */
const COPIES_PER_PASS = 20;

type CopyKey = { runId: string; destinationId: string };

/**
 * Makes one attempt at each of the company's copies that is due. `installationId`: this server's
 * backups folder's (a restored copy's settings name another, and copy nothing: ruling R21).
 */
export async function copyDueBackups(
  work: BackupWork,
  companyId: string,
  installationId: string,
): Promise<void> {
  const due = await work.db
    .select({ runId: backupCopies.runId, destinationId: backupCopies.destinationId })
    .from(backupCopies)
    .innerJoin(backupRuns, eq(backupRuns.id, backupCopies.runId))
    .where(
      and(
        eq(backupRuns.companyId, companyId),
        eq(backupRuns.status, 'succeeded'),
        isNull(backupRuns.deletedAt),
        eq(backupCopies.status, 'pending'),
        lte(backupCopies.nextAttemptAt, work.now()),
      ),
    )
    .orderBy(asc(backupCopies.nextAttemptAt))
    .limit(COPIES_PER_PASS);
  for (const copy of due) {
    if (work.signal.aborted) return;
    await attemptCopy(work, companyId, copy, installationId);
  }
}

async function attemptCopy(
  work: BackupWork,
  companyId: string,
  key: CopyKey,
  installationId: string,
): Promise<void> {
  const held = await runAsSystem(work, companyId, claimBackupCopy, {
    ...key,
    installationId,
    holdUntil: new Date(work.now().getTime() + COPY_HOLD_MS),
  });
  if (!held) return;
  const [run] = await work.db.select().from(backupRuns).where(eq(backupRuns.id, key.runId));
  const [destination] = await work.db
    .select()
    .from(backupDestinations)
    .where(
      and(
        eq(backupDestinations.id, key.destinationId),
        eq(backupDestinations.companyId, companyId),
      ),
    );
  // A destination removed meanwhile took its copy along.
  if (!run?.fileName || !destination) return;
  if (!destination.isEnabled) {
    await giveUpForSwitchedOffDestination(work, companyId, key);
    return;
  }

  const outcome = await upload(work, destination, run.fileName);
  const wasStopped = outcome.status === 'failed' && outcome.errorCode === 'interrupted';
  const finished = await runAsSystem(work, companyId, finishBackupCopy, {
    ...key,
    outcome,
    ...nextAttemptOf(work, outcome, held.attemptCount, wasStopped),
    ...(wasStopped ? { countsAsAttempt: false } : {}),
  });
  // Given up meanwhile (its backup was deleted): this attempt ends quietly.
  if (finished === null) return;

  const fields = { runId: key.runId, destinationId: key.destinationId };
  if (finished.status === 'succeeded') {
    work.logger.info('backup copied', { ...fields, attemptCount: finished.attemptCount });
  } else if (finished.status === 'pending') {
    work.logger.warn('backup copy failed; trying again', {
      ...fields,
      errorCode: finished.errorCode,
    });
  } else {
    work.logger.error('backup copy given up', { ...fields, errorCode: finished.errorCode });
    await alertQuietly(work, companyId, { kind: 'copy_failed', run, destination, copy: finished });
  }
}

/**
 * When a failed attempt is followed by another: after the retry wait for the attempts made so
 * far, at once when the worker stopped (that was no attempt), never after the last.
 */
function nextAttemptOf(
  work: BackupWork,
  outcome: BackupCopyOutcome,
  attemptsBefore: number,
  wasStopped: boolean,
): { nextAttemptAt?: Date } {
  if (outcome.status === 'succeeded') return {};
  if (wasStopped) return { nextAttemptAt: work.now() };
  const wait = COPY_RETRY_WAITS_MS[attemptsBefore];
  return wait === undefined ? {} : { nextAttemptAt: new Date(work.now().getTime() + wait) };
}

async function giveUpForSwitchedOffDestination(
  work: BackupWork,
  companyId: string,
  key: CopyKey,
): Promise<void> {
  const finished = await runAsSystem(work, companyId, finishBackupCopy, {
    ...key,
    outcome: {
      status: 'failed',
      errorCode: 'destination_disabled',
      errorMessage: 'The destination was switched off before the backup was copied',
    },
    countsAsAttempt: false,
  });
  if (finished) work.logger.info('backup copy given up: its destination is switched off', key);
}

async function upload(
  work: BackupWork,
  destination: BackupDestinationRow,
  fileName: string,
): Promise<BackupCopyOutcome> {
  try {
    const client = work.clientFor(destination, { config: work.config });
    await client.upload(join(work.config.backupsDir, fileName), fileName, work.signal);
    return { status: 'succeeded' };
  } catch (error) {
    return copyFailureOf(error);
  }
}

function copyFailureOf(error: unknown): BackupCopyOutcome {
  if (isAbortError(error)) {
    return {
      status: 'failed',
      errorCode: 'interrupted',
      errorMessage: 'The worker stopped during the copy',
    };
  }
  if (error instanceof BackupError) {
    return {
      status: 'failed',
      errorCode: error.code,
      errorMessage: error.message.slice(0, BACKUP_ERROR_MESSAGE_MAX),
    };
  }
  return {
    status: 'failed',
    errorCode: 'unexpected',
    errorMessage: 'The copy failed unexpectedly',
  };
}
