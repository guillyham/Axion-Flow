// The worker's backup bookkeeping (backups design, "Running it"): claiming the next backup to
// make, finishing it, giving up on one whose worker stopped, each copy's attempts, and keeping only
// the newest backups. Only the system runs these (`systemActor`, as the worker does); the worker
// does the work itself (pg_dump, files, uploads) outside any transaction, between these commands.
//
// One backup at a time per company: a claim locks the company's settings row (SKIP LOCKED, so a
// second worker moves on instead of waiting) and starts nothing while one is running; the unique
// index on running backups holds even if that were bypassed. A running backup holds a short lease
// its worker renews while it works (`renewBackupRunLease`); past it, `failExpiredBackupRuns` marks
// it failed (`interrupted`), and the worker removes its partial files. A copy's attempt is held
// for one worker the same way (`claimBackupCopy`).
//
// `is_enabled` governs the schedule only: a backup asked for by hand needs just a saved key
// (controller ruling R12). Two helpers here end what can no longer happen, inside the command
// that makes it so: removing the key fails the backups waiting to start, and deleting a backup
// gives up its copies still waiting (R13).
import {
  backupCopies,
  backupDestinations,
  backupRuns,
  companyBackupSettings,
  type Tx,
} from '@rr/db';
import {
  AppError,
  BACKUP_ERROR_MESSAGE_MAX,
  BACKUP_FILE_NAME_MAX,
  BACKUP_KEEP_COUNT_MAX,
  BACKUP_KEEP_COUNT_MIN,
  backupErrorCodes,
  idInput,
  newId,
  type Actor,
} from '@rr/shared';
import { and, asc, desc, eq, isNull, lte } from 'drizzle-orm';
import { z } from 'zod';
import type { BackupCopyRow, BackupRunRow, BackupSettingsRow } from './backup-overview.js';
import { defineCommand, type CommandContext, type Emit } from './bus.js';

/** Why the worker marks a backup failed when its lease ran out. */
const INTERRUPTED_MESSAGE = 'The worker stopped during the backup and its lease ran out';
const KEY_REMOVED_MESSAGE = 'The encryption key was removed before the backup started';
const BACKUP_DELETED_MESSAGE = 'The backup was deleted before it was copied';
const OTHER_SERVER_MESSAGE = 'The server this database was copied from was making this backup';

/** A worker's mistake in what it asked: the house's `validation` answer, naming the field. */
function invalidInput(path: string, message: string): AppError {
  return new AppError('validation', 400, { issues: [{ path, message }] }, message);
}

const failure = {
  status: z.literal('failed'),
  errorCode: z.enum(backupErrorCodes),
  errorMessage: z.string().min(1).max(BACKUP_ERROR_MESSAGE_MAX),
};

const runOutcome = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('succeeded'),
    fileName: z.string().min(1).max(BACKUP_FILE_NAME_MAX),
    sizeBytes: z.number().int().min(0),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  z.strictObject(failure),
]);
export type BackupRunOutcome = z.infer<typeof runOutcome>;

const copyOutcome = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('succeeded') }),
  z.strictObject(failure),
]);
export type BackupCopyOutcome = z.infer<typeof copyOutcome>;

/** The worker's commands are the system's alone, and for the company it acts for. */
function refuseUnlessSystem(actor: Actor, companyId: string = actor.companyId): void {
  if (actor.kind !== 'system' || companyId !== actor.companyId) {
    throw new AppError('forbidden', 403);
  }
}

/** A scheduled time is due when the schedule is on and it is newer than the last one started. */
function isSlotDue(settings: BackupSettingsRow, slot: Date | undefined): slot is Date {
  if (slot === undefined || !settings.isEnabled) return false;
  return settings.lastScheduledSlotAt === null || slot > settings.lastScheduledSlotAt;
}

function emitStarted(emit: Emit, run: BackupRunRow, scheduledSlotAt: Date | null): void {
  emit({
    type: 'backup.started',
    entityType: 'backup',
    entityId: run.id,
    payload: {
      trigger: run.trigger,
      includesDatabase: run.includesDatabase,
      includesFiles: run.includesFiles,
      publicKey: run.publicKey,
      scheduledSlotAt: scheduledSlotAt?.toISOString() ?? null,
    },
  });
}

/** The oldest backup asked for by hand that waits, locked. */
async function lockQueuedRun(tx: Tx, companyId: string): Promise<BackupRunRow | undefined> {
  const [queued] = await tx
    .select()
    .from(backupRuns)
    .where(and(eq(backupRuns.companyId, companyId), eq(backupRuns.status, 'queued')))
    .orderBy(asc(backupRuns.createdAt), asc(backupRuns.id))
    .limit(1)
    .for('update', { skipLocked: true });
  return queued;
}

async function hasRunningBackup(tx: Tx, companyId: string): Promise<boolean> {
  const [running] = await tx
    .select({ id: backupRuns.id })
    .from(backupRuns)
    .where(and(eq(backupRuns.companyId, companyId), eq(backupRuns.status, 'running')))
    .limit(1);
  return running !== undefined;
}

/** Starts the queued backup under the key saved now. */
async function startQueuedRun(
  tx: Tx,
  ctx: CommandContext,
  queued: BackupRunRow,
  publicKey: string,
  leaseUntil: Date,
): Promise<BackupRunRow> {
  const [started] = await tx
    .update(backupRuns)
    .set({ status: 'running', startedAt: ctx.now, leaseUntil, publicKey, updatedAt: ctx.now })
    .where(eq(backupRuns.id, queued.id))
    .returning();
  return started!;
}

/** Starts a backup for the scheduled time `slot`, and remembers the slot so it runs once. */
async function startScheduledRun(
  tx: Tx,
  ctx: CommandContext,
  settings: BackupSettingsRow & { publicKey: string },
  slot: Date,
  leaseUntil: Date,
): Promise<BackupRunRow> {
  // `updated_at` stays: it says when a person last saved the settings (the "!" counts from it
  // before the first backup), and this is the worker's bookkeeping.
  await tx
    .update(companyBackupSettings)
    .set({ lastScheduledSlotAt: slot, updatedAt: settings.updatedAt })
    .where(eq(companyBackupSettings.companyId, settings.companyId));
  const [started] = await tx
    .insert(backupRuns)
    .values({
      id: newId(),
      companyId: settings.companyId,
      trigger: 'schedule',
      status: 'running',
      startedAt: ctx.now,
      leaseUntil,
      includesDatabase: settings.includesDatabase,
      includesFiles: settings.includesFiles,
      publicKey: settings.publicKey,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    })
    .returning();
  return started!;
}

/**
 * Claims the next backup to make and starts it, holding it until `leaseUntil`: the oldest one
 * asked for by hand, or else a new scheduled one when `scheduledSlotAt` (the newest scheduled time
 * that has passed, as the worker works it out in the company's time zone) is newer than the last
 * one started. A slot missed while the worker was down therefore runs once, not once per slot.
 * Null when there is nothing to do: no key, another backup running, nothing waiting and no slot
 * due (or the schedule switched off). The backup is encrypted with the key saved at this moment,
 * and keeps it (`publicKey`) when the key changes later. A slot later than now is the worker's
 * mistake (`validation`). Emits `backup.started`.
 */
export const claimBackupRun = defineCommand({
  name: 'backups.claim_run',
  input: z.strictObject({
    companyId: idInput,
    /** This server's backups folder's id (installation-id.ts). */
    installationId: idInput,
    scheduledSlotAt: z.date().optional(),
    leaseUntil: z.date(),
  }),
  async run(tx, ctx, input, io): Promise<BackupRunRow | null> {
    refuseUnlessSystem(ctx.actor, input.companyId);
    if (input.scheduledSlotAt !== undefined && input.scheduledSlotAt > ctx.now) {
      throw invalidInput('scheduledSlotAt', 'A scheduled time that has not come yet');
    }
    const [settings] = await tx
      .select()
      .from(companyBackupSettings)
      .where(eq(companyBackupSettings.companyId, input.companyId))
      .for('update', { skipLocked: true });
    if (!settings || settings.publicKey === null) return null;
    if (!(await isThisServers(tx, settings, input.installationId))) return null;
    const { publicKey } = settings;
    if (await hasRunningBackup(tx, input.companyId)) return null;

    // A backup asked for by hand goes first and leaves a due slot for the next claim: one queued
    // at slot time means two backups back to back, on purpose (each was asked for).
    const queued = await lockQueuedRun(tx, input.companyId);
    if (queued) {
      const started = await startQueuedRun(tx, ctx, queued, publicKey, input.leaseUntil);
      emitStarted(io.emit, started, null);
      return started;
    }

    if (!isSlotDue(settings, input.scheduledSlotAt)) return null;
    const slot = input.scheduledSlotAt;
    const started = await startScheduledRun(
      tx,
      ctx,
      { ...settings, publicKey },
      slot,
      input.leaseUntil,
    );
    emitStarted(io.emit, started, slot);
    return started;
  },
});

/**
 * Starts the backup of what is here before a restore takes its place (restore design, 2026-12-16):
 * always whole, and encrypted with the restored backup's own key, which the person has just shown
 * to have, whatever key is saved. Works without backup settings. Another backup running:
 * `backup_running`. Emits `backup.started`.
 */
export const claimSafetyBackup = defineCommand({
  name: 'backups.claim_safety_backup',
  input: z.strictObject({
    companyId: idInput,
    publicKey: z.string().min(1).max(128),
    leaseUntil: z.date(),
  }),
  async run(tx, ctx, input, io): Promise<BackupRunRow> {
    refuseUnlessSystem(ctx.actor, input.companyId);
    // As a claim does first, so the worker's and this one never both start.
    await tx
      .select({ companyId: companyBackupSettings.companyId })
      .from(companyBackupSettings)
      .where(eq(companyBackupSettings.companyId, input.companyId))
      .for('update');
    if (await hasRunningBackup(tx, input.companyId)) throw new AppError('backup_running', 409);
    const [started] = await tx
      .insert(backupRuns)
      .values({
        id: newId(),
        companyId: input.companyId,
        trigger: 'manual',
        status: 'running',
        startedAt: ctx.now,
        leaseUntil: input.leaseUntil,
        includesDatabase: true,
        includesFiles: true,
        publicKey: input.publicKey,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      })
      .returning();
    emitStarted(io.emit, started!, null);
    return started!;
  },
});

/**
 * Whether the settings run on this server (ruling R21). Settings that record none yet (saved
 * before the worker made its folder's id) are this server's from now on: the id is recorded,
 * before any backup starts, so every dump carries it. Settings that record another server's are a
 * database restored or copied here: nothing starts and nothing is copied until "Ativar backups
 * neste servidor" (`adoptBackupInstallation`). `updated_at` stays, as for the slot.
 */
async function isThisServers(
  tx: Tx,
  settings: BackupSettingsRow,
  installationId: string,
): Promise<boolean> {
  if (settings.installationId !== null) return settings.installationId === installationId;
  await tx
    .update(companyBackupSettings)
    .set({ installationId, updatedAt: settings.updatedAt })
    .where(eq(companyBackupSettings.companyId, settings.companyId));
  return true;
}

/** One waiting copy of the new backup for each destination switched on. */
async function queueCopies(tx: Tx, ctx: CommandContext, run: BackupRunRow): Promise<void> {
  // Shared locks: a destination removed meanwhile waits for this commit, then takes its copy along.
  const destinations = await tx
    .select({ id: backupDestinations.id })
    .from(backupDestinations)
    .where(
      and(eq(backupDestinations.companyId, run.companyId), eq(backupDestinations.isEnabled, true)),
    )
    .orderBy(asc(backupDestinations.id))
    .for('share');
  if (destinations.length === 0) return;
  await tx.insert(backupCopies).values(
    destinations.map((destination) => ({
      runId: run.id,
      destinationId: destination.id,
      status: 'pending' as const,
      attemptCount: 0,
      nextAttemptAt: ctx.now,
    })),
  );
}

/**
 * Records how a running backup ended. Succeeded: its file, size and SHA-256, and one waiting copy
 * per destination switched on (`backup.succeeded`). Failed: the error code and a short message
 * (`backup.failed`). Null, changing nothing, when the backup is not running any more (its lease
 * ran out and it was marked failed meanwhile).
 *
 * The same success recorded again (the same file and SHA-256) returns the run as it is, with no
 * second event or copies: the worker tries again when it gets no answer, and an answer lost after
 * the commit would otherwise read as a lost lease, and the worker would remove the recorded file.
 */
export const finishBackupRun = defineCommand({
  name: 'backups.finish_run',
  input: z.strictObject({ id: idInput, outcome: runOutcome }),
  async run(tx, ctx, input, io): Promise<BackupRunRow | null> {
    refuseUnlessSystem(ctx.actor);
    const [run] = await tx
      .select()
      .from(backupRuns)
      .where(and(eq(backupRuns.id, input.id), eq(backupRuns.companyId, ctx.actor.companyId)))
      .for('update');
    if (!run) return null;
    const { outcome } = input;
    if (isRecordedAlready(run, outcome)) return run;
    if (run.status !== 'running') return null;

    if (outcome.status === 'succeeded') {
      const [finished] = await tx
        .update(backupRuns)
        .set({
          status: 'succeeded',
          finishedAt: ctx.now,
          leaseUntil: null,
          fileName: outcome.fileName,
          sizeBytes: outcome.sizeBytes,
          sha256: outcome.sha256,
          updatedAt: ctx.now,
        })
        .where(eq(backupRuns.id, run.id))
        .returning();
      await queueCopies(tx, ctx, finished!);
      io.emit({
        type: 'backup.succeeded',
        entityType: 'backup',
        entityId: run.id,
        payload: {
          fileName: outcome.fileName,
          sizeBytes: outcome.sizeBytes,
          sha256: outcome.sha256,
        },
      });
      return finished!;
    }

    const failed = await markFailed(tx, ctx, run, outcome.errorCode, outcome.errorMessage);
    io.emit({
      type: 'backup.failed',
      entityType: 'backup',
      entityId: run.id,
      payload: { errorCode: outcome.errorCode, errorMessage: outcome.errorMessage },
    });
    return failed;
  },
});

/** Whether `run` already succeeded with this very file: a finish tried again. */
function isRecordedAlready(run: BackupRunRow, outcome: BackupRunOutcome): boolean {
  return (
    run.status === 'succeeded' &&
    outcome.status === 'succeeded' &&
    run.fileName === outcome.fileName &&
    run.sha256 === outcome.sha256
  );
}

async function markFailed(
  tx: Tx,
  ctx: CommandContext,
  run: BackupRunRow,
  errorCode: string,
  errorMessage: string,
): Promise<BackupRunRow> {
  const [failed] = await tx
    .update(backupRuns)
    .set({
      status: 'failed',
      finishedAt: ctx.now,
      leaseUntil: null,
      errorCode,
      errorMessage,
      updatedAt: ctx.now,
    })
    .where(eq(backupRuns.id, run.id))
    .returning();
  return failed!;
}

/**
 * Marks failed (`interrupted`) the company's running backups whose lease ran out by `now`: their
 * worker stopped. Returns them, so the worker removes what they left half-written. Emits
 * `backup.failed` for each.
 */
export const failExpiredBackupRuns = defineCommand({
  name: 'backups.fail_expired_runs',
  input: z.strictObject({ now: z.date() }),
  async run(tx, ctx, input, io): Promise<BackupRunRow[]> {
    refuseUnlessSystem(ctx.actor);
    const expired = await tx
      .select()
      .from(backupRuns)
      .where(
        and(
          eq(backupRuns.companyId, ctx.actor.companyId),
          eq(backupRuns.status, 'running'),
          lte(backupRuns.leaseUntil, input.now),
        ),
      )
      .orderBy(asc(backupRuns.id))
      .for('update', { skipLocked: true });

    const failed: BackupRunRow[] = [];
    for (const run of expired) {
      failed.push(await markFailed(tx, ctx, run, 'interrupted', INTERRUPTED_MESSAGE));
      io.emit({
        type: 'backup.failed',
        entityType: 'backup',
        entityId: run.id,
        payload: { errorCode: 'interrupted', errorMessage: INTERRUPTED_MESSAGE },
      });
    }
    return failed;
  },
});

/**
 * Moves a running backup's lease on to `leaseUntil`: its worker calls it while the backup goes,
 * so a big backup is never taken for a stopped one, and a worker that really stopped is noticed
 * within one short lease. Null, changing nothing, when the backup is not running any more (its
 * lease ran out and another worker marked it failed): the worker then stops it. No event: a lease
 * is the worker's bookkeeping, not history (as editor leases, description-edit.ts).
 */
export const renewBackupRunLease = defineCommand({
  name: 'backups.renew_run_lease',
  input: z.strictObject({ id: idInput, leaseUntil: z.date() }),
  async run(tx, ctx, input): Promise<BackupRunRow | null> {
    refuseUnlessSystem(ctx.actor);
    const [run] = await tx
      .select()
      .from(backupRuns)
      .where(and(eq(backupRuns.id, input.id), eq(backupRuns.companyId, ctx.actor.companyId)))
      .for('update');
    if (!run || run.status !== 'running') return null;
    const [renewed] = await tx
      .update(backupRuns)
      .set({ leaseUntil: input.leaseUntil, updatedAt: ctx.now })
      .where(eq(backupRuns.id, run.id))
      .returning();
    return renewed!;
  },
});

/**
 * Holds a copy whose attempt is due (pending, `nextAttemptAt` passed) for the worker about to
 * make it, by moving `nextAttemptAt` on to `holdUntil` (past the upload's own deadline): another
 * worker then leaves it alone, and if this one stops mid-copy the copy is due again after that.
 * So while an attempt is in flight, `next_attempt_at` is this hold (hours ahead), not when a next
 * attempt is planned: a screen must not show a pending copy's future `nextAttemptAt` as "next
 * attempt at" (the copy responses leave it out today).
 * Null when it is not due, not waiting, its backup was deleted, another worker holds its lock, or
 * the settings are another server's (a restored copy). The attempt itself is recorded by
 * `finishBackupCopy`. No event: bookkeeping, as the lease.
 */
export const claimBackupCopy = defineCommand({
  name: 'backups.claim_copy',
  input: z.strictObject({
    runId: idInput,
    destinationId: idInput,
    /** This server's backups folder's id: a restored copy never copies (ruling R21). */
    installationId: idInput,
    holdUntil: z.date(),
  }),
  async run(tx, ctx, input): Promise<BackupCopyRow | null> {
    refuseUnlessSystem(ctx.actor);
    if (input.holdUntil <= ctx.now) {
      throw invalidInput('holdUntil', 'A hold that has already ended');
    }
    const [settings] = await tx
      .select({ installationId: companyBackupSettings.installationId })
      .from(companyBackupSettings)
      .where(eq(companyBackupSettings.companyId, ctx.actor.companyId));
    const recorded = settings?.installationId ?? null;
    if (recorded !== null && recorded !== input.installationId) return null;
    const [run] = await tx
      .select({ id: backupRuns.id, deletedAt: backupRuns.deletedAt })
      .from(backupRuns)
      .where(and(eq(backupRuns.id, input.runId), eq(backupRuns.companyId, ctx.actor.companyId)));
    if (!run || run.deletedAt !== null) return null;
    const copyKey = and(
      eq(backupCopies.runId, input.runId),
      eq(backupCopies.destinationId, input.destinationId),
    );
    const [copy] = await tx
      .select()
      .from(backupCopies)
      .where(copyKey)
      .for('update', { skipLocked: true });
    const isDue = copy?.nextAttemptAt != null && copy.nextAttemptAt <= ctx.now;
    if (!copy || copy.status !== 'pending' || !isDue) return null;
    const [held] = await tx
      .update(backupCopies)
      .set({ nextAttemptAt: input.holdUntil })
      .where(copyKey)
      .returning();
    return held!;
  },
});

/** The copy of the company's backup `runId` to `destinationId`, locked. */
async function lockCopy(
  tx: Tx,
  companyId: string,
  runId: string,
  destinationId: string,
): Promise<BackupCopyRow | undefined> {
  const [run] = await tx
    .select({ id: backupRuns.id })
    .from(backupRuns)
    .where(and(eq(backupRuns.id, runId), eq(backupRuns.companyId, companyId)));
  if (!run) return undefined;
  const [copy] = await tx
    .select()
    .from(backupCopies)
    .where(and(eq(backupCopies.runId, runId), eq(backupCopies.destinationId, destinationId)))
    .for('update');
  return copy;
}

/**
 * Records one attempt at copying a backup to a destination. Succeeded: the copy is done
 * (`backup.copy_succeeded`). Failed: with `nextAttemptAt` it waits for that attempt; without, it
 * was the last and the copy is given up (`backup.copy_failed` either way, saying which). Null,
 * changing nothing, when the copy is not waiting (done, given up, or its destination removed).
 * `countsAsAttempt: false`: no attempt was really made (the worker stopped mid-copy, or the
 * destination was switched off), so the attempts are kept as they were.
 */
export const finishBackupCopy = defineCommand({
  name: 'backups.finish_copy',
  input: z.strictObject({
    runId: idInput,
    destinationId: idInput,
    outcome: copyOutcome,
    nextAttemptAt: z.date().optional(),
    countsAsAttempt: z.boolean().optional(),
  }),
  async run(tx, ctx, input, io): Promise<BackupCopyRow | null> {
    if (input.outcome.status === 'succeeded' && input.nextAttemptAt !== undefined) {
      throw invalidInput('nextAttemptAt', 'A copy that went through has no next attempt');
    }
    refuseUnlessSystem(ctx.actor);
    const copy = await lockCopy(tx, ctx.actor.companyId, input.runId, input.destinationId);
    if (!copy || copy.status !== 'pending') return null;

    const attemptCount = copy.attemptCount + (input.countsAsAttempt === false ? 0 : 1);
    const { outcome } = input;
    const copyKey = and(
      eq(backupCopies.runId, copy.runId),
      eq(backupCopies.destinationId, copy.destinationId),
    );
    if (outcome.status === 'succeeded') {
      const [done] = await tx
        .update(backupCopies)
        .set({
          status: 'succeeded',
          attemptCount,
          nextAttemptAt: null,
          finishedAt: ctx.now,
          errorCode: null,
          errorMessage: null,
        })
        .where(copyKey)
        .returning();
      io.emit({
        type: 'backup.copy_succeeded',
        entityType: 'backup',
        entityId: copy.runId,
        payload: { destinationId: copy.destinationId, attemptCount },
      });
      return done!;
    }

    const nextAttemptAt = input.nextAttemptAt ?? null;
    const [failed] = await tx
      .update(backupCopies)
      .set({
        status: nextAttemptAt === null ? 'failed' : 'pending',
        attemptCount,
        nextAttemptAt,
        finishedAt: nextAttemptAt === null ? ctx.now : null,
        errorCode: outcome.errorCode,
        errorMessage: outcome.errorMessage,
      })
      .where(copyKey)
      .returning();
    io.emit({
      type: 'backup.copy_failed',
      entityType: 'backup',
      entityId: copy.runId,
      payload: {
        destinationId: copy.destinationId,
        attemptCount,
        errorCode: outcome.errorCode,
        errorMessage: outcome.errorMessage,
        nextAttemptAt: nextAttemptAt?.toISOString() ?? null,
      },
    });
    return failed!;
  },
});

/**
 * Keeps the newest `keep` backups whose file is on the server (Manter) and marks the older ones
 * deleted by retention; backups deleted by hand do not count. Returns those marked, so the worker
 * removes their files after commit. Emits `backup.deleted` (`reason: 'retention'`) for each.
 */
export const pruneBackups = defineCommand({
  name: 'backups.prune',
  input: z.strictObject({
    companyId: idInput,
    keep: z.number().int().min(BACKUP_KEEP_COUNT_MIN).max(BACKUP_KEEP_COUNT_MAX),
  }),
  async run(tx, ctx, input, io): Promise<BackupRunRow[]> {
    refuseUnlessSystem(ctx.actor, input.companyId);
    const kept = await tx
      .select()
      .from(backupRuns)
      .where(
        and(
          eq(backupRuns.companyId, input.companyId),
          eq(backupRuns.status, 'succeeded'),
          isNull(backupRuns.deletedAt),
        ),
      )
      .orderBy(desc(backupRuns.createdAt), desc(backupRuns.id))
      .for('update');

    const pruned: BackupRunRow[] = [];
    for (const run of kept.slice(input.keep)) {
      const [deleted] = await tx
        .update(backupRuns)
        .set({ deletedAt: ctx.now, deleteReason: 'retention', updatedAt: ctx.now })
        .where(eq(backupRuns.id, run.id))
        .returning();
      pruned.push(deleted!);
      io.emit({
        type: 'backup.deleted',
        entityType: 'backup',
        entityId: run.id,
        payload: { fileName: run.fileName!, reason: 'retention' },
      });
      await giveUpWaitingCopies(tx, ctx, io.emit, run.id);
    }
    return pruned;
  },
});

/**
 * Fails the company's backups waiting to start (`public_key_required`), one `backup.failed` each:
 * the key was removed, so nothing could encrypt them (R12). Called by `saveBackupSettings` after it
 * locked the settings row, which a claim locks first too.
 */
export async function failQueuedRunsWithoutKey(
  tx: Tx,
  ctx: CommandContext,
  emit: Emit,
  companyId: string,
): Promise<void> {
  const queued = await tx
    .select()
    .from(backupRuns)
    .where(and(eq(backupRuns.companyId, companyId), eq(backupRuns.status, 'queued')))
    .orderBy(asc(backupRuns.createdAt), asc(backupRuns.id))
    .for('update');
  for (const run of queued) {
    await markFailed(tx, ctx, run, 'public_key_required', KEY_REMOVED_MESSAGE);
    emit({
      type: 'backup.failed',
      entityType: 'backup',
      entityId: run.id,
      payload: { errorCode: 'public_key_required', errorMessage: KEY_REMOVED_MESSAGE },
    });
  }
}

/**
 * Gives up the copies of a deleted backup that still wait (`backup_deleted`), one
 * `backup.copy_failed` each, so the worker does not copy a file that is going away (R13). Their
 * attempts so far are kept as they were. Called with the backup's row locked.
 */
export async function giveUpWaitingCopies(
  tx: Tx,
  ctx: CommandContext,
  emit: Emit,
  runId: string,
): Promise<void> {
  const waiting = await tx
    .select()
    .from(backupCopies)
    .where(and(eq(backupCopies.runId, runId), eq(backupCopies.status, 'pending')))
    .orderBy(asc(backupCopies.destinationId))
    .for('update');
  for (const copy of waiting) {
    await tx
      .update(backupCopies)
      .set({
        status: 'failed',
        nextAttemptAt: null,
        finishedAt: ctx.now,
        errorCode: 'backup_deleted',
        errorMessage: BACKUP_DELETED_MESSAGE,
      })
      .where(
        and(eq(backupCopies.runId, runId), eq(backupCopies.destinationId, copy.destinationId)),
      );
    emit({
      type: 'backup.copy_failed',
      entityType: 'backup',
      entityId: runId,
      payload: {
        destinationId: copy.destinationId,
        attemptCount: copy.attemptCount,
        errorCode: 'backup_deleted',
        errorMessage: BACKUP_DELETED_MESSAGE,
        nextAttemptAt: null,
      },
    });
  }
}

/**
 * For "Ativar backups neste servidor" (`adoptBackupInstallation`, ruling R21), with the settings
 * row locked: ends the backups the other folder's server was making or about to make
 * (`interrupted`, one `backup.failed` each; the worker sends no alert, nobody here failed), then
 * takes off the list every backup that is not this server's: one is only when it was made and a
 * file of its name and its size is in this server's folder (`presentFiles`); a name alone may be
 * this server's own backup of the same minute. The rest are marked `not_on_this_server` (one
 * `backup.deleted` for each with a file, its waiting copies given up): their files are the other
 * server's, and so are their failures; they are no longer listed, counted in the space or read by
 * the "!", and the worker never removes a file for them.
 *
 * The runs are locked newest first, in the order `pruneBackups` locks them, so the two can never
 * wait on each other (the worker prunes only settings that are this server's, so they hardly
 * meet).
 */
export async function endOtherServersBackups(
  tx: Tx,
  ctx: CommandContext,
  emit: Emit,
  companyId: string,
  presentFiles: readonly { name: string; sizeBytes: number }[],
): Promise<{ runsNotOnThisServer: number; runsInterrupted: number }> {
  const listed = await tx
    .select()
    .from(backupRuns)
    .where(and(eq(backupRuns.companyId, companyId), isNull(backupRuns.deletedAt)))
    .orderBy(desc(backupRuns.createdAt), desc(backupRuns.id))
    .for('update');
  const sizeOf = new Map(presentFiles.map((file) => [file.name, file.sizeBytes]));
  let runsInterrupted = 0;
  let runsNotOnThisServer = 0;
  for (const run of listed) {
    if (run.status === 'queued' || run.status === 'running') {
      await markFailed(tx, ctx, run, 'interrupted', OTHER_SERVER_MESSAGE);
      emit({
        type: 'backup.failed',
        entityType: 'backup',
        entityId: run.id,
        payload: { errorCode: 'interrupted', errorMessage: OTHER_SERVER_MESSAGE },
      });
      runsInterrupted += 1;
    }
    const isHere =
      run.status === 'succeeded' &&
      run.fileName !== null &&
      run.sizeBytes !== null &&
      sizeOf.get(run.fileName) === run.sizeBytes;
    if (isHere) continue;

    await tx
      .update(backupRuns)
      .set({
        deletedAt: ctx.now,
        deletedById: ctx.actor.userId,
        deleteReason: 'not_on_this_server',
        updatedAt: ctx.now,
      })
      .where(eq(backupRuns.id, run.id));
    if (run.fileName !== null) {
      emit({
        type: 'backup.deleted',
        entityType: 'backup',
        entityId: run.id,
        payload: { fileName: run.fileName, reason: 'not_on_this_server' },
      });
    }
    await giveUpWaitingCopies(tx, ctx, emit, run.id);
    runsNotOnThisServer += 1;
  }
  return { runsNotOnThisServer, runsInterrupted };
}
