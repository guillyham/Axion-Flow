// Configurações › Backup, the administrator's commands (backups design, "Commands and events"):
// the schedule and the encryption key, the destinations a copy of each backup goes to, "Fazer
// backup agora", Excluir and Baixar. Administrators only (`canManageBackups` of visibility.ts);
// everyone else gets `not_found`, as if there were nothing there. The worker's own steps are the
// system commands of backup-runs.ts; what the tab reads is in backup-overview.ts.
//
// A destination's secret (the S3 secret access key, or the SFTP password or private key) arrives
// here already encrypted (the route does it with RR_SECRETS_KEY, bound to the destination's id:
// `secretContext.backupDestinationSecret`), so the command never holds it in the clear, and its
// events record only whether it changed. As in the E-mail tab, the saved secret belongs to the
// place it was typed for: moving a destination elsewhere with the secret kept would send it to the
// new place, so such a move needs the secret typed again (`secret_required`).
import {
  backupDestinations,
  backupRuns,
  canManageBackups,
  companyBackupSettings,
  type Tx,
} from '@rr/db';
import {
  AppError,
  BACKUP_FILE_NAME_MAX,
  idInput,
  newId,
  saveBackupDestinationBody,
  saveBackupSettingsBody,
  type Actor,
  type AdoptBackupInstallationResponse,
  type BackupDestinationResponse,
  type BackupRunResponse,
  type BackupSettingsResponse,
} from '@rr/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { canEncryptTo } from '../backups/age-public-key.js';
import {
  backupDestinationResponseOf,
  backupRunResponseOf,
  backupSettingsResponseOf,
  clockTimeOf,
  inWeekOrder,
  isRestoredCopy,
  type BackupDestinationRow,
  type BackupRunRow,
  type BackupSettingsRow,
} from './backup-overview.js';
import {
  endOtherServersBackups,
  failQueuedRunsWithoutKey,
  giveUpWaitingCopies,
} from './backup-runs.js';
import { defineCommand } from './bus.js';

// The routes (and /auth/me) read through these too; they live in backup-overview.ts.
export { backupProblemOf, readBackupOverview } from './backup-overview.js';

/** `backup_destinations.secret_encrypted`'s length: a 10 000-character secret, encrypted. */
const ENCRYPTED_SECRET_MAX = 16_384;

async function refuseUnlessAdministrator(tx: Tx, actor: Actor): Promise<void> {
  if (!(await canManageBackups(tx, actor))) throw new AppError('not_found', 404);
}

/** Only the fields that differ, on both sides (every field of `after` when there was nothing). */
function differences<Fields extends Record<string, unknown>>(
  before: Fields | null,
  after: Fields,
): { before: Partial<Fields>; after: Partial<Fields> } {
  const changedBefore: Partial<Fields> = {};
  const changedAfter: Partial<Fields> = {};
  for (const key of Object.keys(after) as (keyof Fields)[]) {
    if (before !== null && sameValue(before[key], after[key])) continue;
    if (before !== null) changedBefore[key] = before[key];
    changedAfter[key] = after[key];
  }
  return { before: changedBefore, after: changedAfter };
}

/** Lists (the week days) compare by their items, everything else as it is. */
function sameValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => item === right[index]);
  }
  return left === right;
}

// ---------------------------------------------------------------------------------------------
// Agenda, Manter, Incluir and the key

/** The settings' fields as `backup.settings_saved` records them: all but the key. */
function settingsEventFieldsOf(row: BackupSettingsRow) {
  return {
    isEnabled: row.isEnabled,
    scheduleWeekDays: inWeekOrder(row.scheduleWeekDays),
    scheduleTimeOfDay: clockTimeOf(row.scheduleTimeOfDay),
    keepBackupCount: row.keepBackupCount,
    includesDatabase: row.includesDatabase,
    includesFiles: row.includesFiles,
  };
}

/** `added` when there was no key: the log then says the key was set, not replaced. */
function publicKeyEventValue(
  old: string | null,
  next: string | null,
): 'unchanged' | 'added' | 'changed' | 'removed' {
  if (old === next) return 'unchanged';
  if (old === null) return 'added';
  if (next === null) return 'removed';
  return 'changed';
}

/**
 * The server the settings run on (ruling R21): the one recorded, else this one when this save
 * switches backups on. Never another: on a restored copy only "Ativar backups neste servidor"
 * moves them here, so saving the settings cannot quietly start backups to the first server's
 * destinations.
 */
function serverOfSettings(
  existing: BackupSettingsRow | undefined,
  input: { isEnabled: boolean; installationId?: string | null | undefined },
): string | null {
  if (existing?.installationId != null) return existing.installationId;
  return input.isEnabled ? (input.installationId ?? null) : null;
}

/**
 * Saves the company's backup settings (`saveBackupSettingsBody`). `publicKey` left out keeps the
 * saved one. Switched on with no key saved: `public_key_required` (422), since nothing could
 * encrypt the backups. A key age cannot encrypt to (a mistyped letter fails its checksum):
 * `public_key_invalid` (422). Emits `backup.settings_saved` with the changed fields and whether the key
 * changed; saving the same again emits nothing. The worker's `last_scheduled_slot_at` is kept.
 * Removing the key fails the backups still waiting to start (`failQueuedRunsWithoutKey`).
 * `installationId`: this server's, recorded by the first save that switches backups on.
 */
export const saveBackupSettings = defineCommand({
  name: 'backups.save_settings',
  input: saveBackupSettingsBody.safeExtend({
    /** This server's backups folder's id, as the route read it; null: not made yet. */
    installationId: idInput.nullable().optional(),
  }),
  async run(tx, ctx, input, io): Promise<BackupSettingsResponse> {
    await refuseUnlessAdministrator(tx, ctx.actor);
    const companyId = ctx.actor.companyId;
    const [existing] = await tx
      .select()
      .from(companyBackupSettings)
      .where(eq(companyBackupSettings.companyId, companyId))
      .for('update');

    const oldKey = existing?.publicKey ?? null;
    const newKey = input.publicKey === undefined ? oldKey : input.publicKey;
    if (input.isEnabled && newKey === null) throw new AppError('public_key_required', 422);
    // Only a key pasted now: a saved one was checked when it was saved.
    if (newKey !== null && newKey !== oldKey && !canEncryptTo(newKey)) {
      throw new AppError('public_key_invalid', 422);
    }
    const next: BackupSettingsRow = {
      companyId,
      isEnabled: input.isEnabled,
      scheduleWeekDays: inWeekOrder(input.scheduleWeekDays),
      scheduleTimeOfDay: input.scheduleTimeOfDay,
      keepBackupCount: input.keepBackupCount,
      includesDatabase: input.includesDatabase,
      includesFiles: input.includesFiles,
      publicKey: newKey,
      lastScheduledSlotAt: existing?.lastScheduledSlotAt ?? null,
      installationId: serverOfSettings(existing, input),
      createdAt: existing?.createdAt ?? ctx.now,
      updatedAt: ctx.now,
    };

    const fields = differences(
      existing ? settingsEventFieldsOf(existing) : null,
      settingsEventFieldsOf(next),
    );
    const publicKey = publicKeyEventValue(oldKey, newKey);
    const nothingChanged = Object.keys(fields.after).length === 0 && publicKey === 'unchanged';
    if (existing && nothingChanged) return backupSettingsResponseOf(existing);

    if (existing) {
      await tx
        .update(companyBackupSettings)
        .set(next)
        .where(eq(companyBackupSettings.companyId, companyId));
    } else {
      await tx.insert(companyBackupSettings).values(next);
    }
    io.emit({
      type: 'backup.settings_saved',
      entityType: 'company',
      entityId: companyId,
      payload: { isFirstSave: !existing, ...fields, publicKey },
    });
    if (publicKey === 'removed') await failQueuedRunsWithoutKey(tx, ctx, io.emit, companyId);
    return backupSettingsResponseOf(next);
  },
});

// ---------------------------------------------------------------------------------------------
// Destinations

/** What to do with a destination's secret, as `PasswordChange` does for the SMTP password. */
const secretChange = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('keep') }),
  z.strictObject({
    kind: z.literal('replace'),
    encrypted: z.string().min(1).max(ENCRYPTED_SECRET_MAX),
  }),
  z.strictObject({ kind: z.literal('remove') }),
]);
export type SecretChange = z.infer<typeof secretChange>;

const [s3DestinationBody, sftpDestinationBody] = saveBackupDestinationBody.options;

/** `saveBackupDestinationBody` without the secret, which comes encrypted beside it. */
const destinationSettings = z.discriminatedUnion('kind', [
  s3DestinationBody.omit({ secret: true }),
  sftpDestinationBody.omit({ secret: true }),
]);
export type BackupDestinationSettings = z.infer<typeof destinationSettings>;

/** A destination's fields as its events record them: everything but the secret. */
type DestinationFields = Omit<
  BackupDestinationRow,
  'id' | 'companyId' | 'kind' | 'secretEncrypted' | 'createdAt' | 'updatedAt'
>;

const NO_KIND_FIELDS = {
  s3Endpoint: null,
  s3Region: null,
  s3Bucket: null,
  s3Prefix: null,
  s3AccessKeyId: null,
  sftpHost: null,
  sftpPort: null,
  sftpUsername: null,
  sftpFolder: null,
  sftpAuthentication: null,
  sftpHostKeySha256: null,
} as const;

function destinationFieldsOfRow(row: BackupDestinationRow): DestinationFields {
  return {
    name: row.name,
    isEnabled: row.isEnabled,
    s3Endpoint: row.s3Endpoint,
    s3Region: row.s3Region,
    s3Bucket: row.s3Bucket,
    s3Prefix: row.s3Prefix,
    s3AccessKeyId: row.s3AccessKeyId,
    sftpHost: row.sftpHost,
    sftpPort: row.sftpPort,
    sftpUsername: row.sftpUsername,
    sftpFolder: row.sftpFolder,
    sftpAuthentication: row.sftpAuthentication,
    sftpHostKeySha256: row.sftpHostKeySha256,
  };
}

/** Host names compare without case: `NAS.example.test` is `nas.example.test`. */
function sameHost(left: string | null, right: string | null): boolean {
  return left?.toLowerCase() === right?.toLowerCase();
}

/**
 * The SFTP server's key fingerprint to keep pinned: the one given, else the saved one while the
 * host stays the same. Another host is another server, whose key is not the saved one.
 */
function pinnedHostKey(
  existing: BackupDestinationRow | undefined,
  settings: Extract<BackupDestinationSettings, { kind: 'sftp' }>,
): string | null {
  if (settings.sftpHostKeySha256 !== undefined) return settings.sftpHostKeySha256;
  if (!existing || !sameHost(existing.sftpHost, settings.sftpHost)) return null;
  return existing.sftpHostKeySha256;
}

/** The destination's fields after the save: only its kind's columns are set. */
function nextDestinationFields(
  existing: BackupDestinationRow | undefined,
  settings: BackupDestinationSettings,
): DestinationFields {
  const common = { ...NO_KIND_FIELDS, name: settings.name, isEnabled: settings.isEnabled };
  if (settings.kind === 's3') {
    return {
      ...common,
      s3Endpoint: settings.s3Endpoint,
      s3Region: settings.s3Region,
      s3Bucket: settings.s3Bucket,
      s3Prefix: settings.s3Prefix,
      s3AccessKeyId: settings.s3AccessKeyId,
    };
  }
  return {
    ...common,
    sftpHost: settings.sftpHost,
    sftpPort: settings.sftpPort,
    sftpUsername: settings.sftpUsername,
    sftpFolder: settings.sftpFolder,
    sftpAuthentication: settings.sftpAuthentication,
    sftpHostKeySha256: pinnedHostKey(existing, settings),
  };
}

/** The secret would reach another place: another S3 endpoint or bucket, or SFTP server or login. */
function movesDestination(existing: BackupDestinationRow, next: DestinationFields): boolean {
  if (existing.kind === 's3') {
    return existing.s3Endpoint !== next.s3Endpoint || existing.s3Bucket !== next.s3Bucket;
  }
  return (
    !sameHost(existing.sftpHost, next.sftpHost) ||
    existing.sftpPort !== next.sftpPort ||
    existing.sftpUsername !== next.sftpUsername
  );
}

function refuseKeptSecretOnMove(
  existing: BackupDestinationRow | undefined,
  next: DestinationFields,
  change: SecretChange,
): void {
  if (change.kind !== 'keep' || !existing?.secretEncrypted) return;
  if (movesDestination(existing, next)) throw new AppError('secret_required', 422);
}

function nextSecret(old: string | null, change: SecretChange): string | null {
  if (change.kind === 'replace') return change.encrypted;
  if (change.kind === 'remove') return null;
  return old;
}

/** A new secret is always "changed": two encryptions of one secret never look alike. */
function secretEventValue(
  old: string | null,
  change: SecretChange,
): 'unchanged' | 'changed' | 'removed' {
  if (change.kind === 'replace') return 'changed';
  if (change.kind === 'remove' && old !== null) return 'removed';
  return 'unchanged';
}

/**
 * The row `saveBackupDestination` works on, locked: for `update` the company's destination with
 * that id (else `not_found`), of the same kind (a destination keeps its kind: `conflict`); for
 * `create` none, and no other destination of that kind in the company (`destination_exists`; the
 * unique index on company and kind settles two saves at the same moment).
 */
async function lockDestinationToSave(
  tx: Tx,
  companyId: string,
  input: { mode: 'create' | 'update'; id: string; settings: BackupDestinationSettings },
): Promise<BackupDestinationRow | undefined> {
  const [existing] = await tx
    .select()
    .from(backupDestinations)
    .where(eq(backupDestinations.id, input.id))
    .for('update');

  if (input.mode === 'update') {
    if (!existing || existing.companyId !== companyId) throw new AppError('not_found', 404);
    if (existing.kind !== input.settings.kind) {
      throw new AppError('conflict', 409, undefined, 'A destination keeps its kind');
    }
    return existing;
  }

  if (existing) throw new AppError('conflict', 409, undefined, 'This destination exists already');
  const [sameKind] = await tx
    .select({ id: backupDestinations.id })
    .from(backupDestinations)
    .where(
      and(
        eq(backupDestinations.companyId, companyId),
        eq(backupDestinations.kind, input.settings.kind),
      ),
    );
  if (sameKind) throw new AppError('destination_exists', 409);
  return undefined;
}

/**
 * Saves a backup destination. Input: `{ mode, id, settings, secret }`: `create` with the id the
 * route made (it encrypted the secret for it), or `update` of the company's destination with that
 * id; the fields of `saveBackupDestinationBody` without the secret; and what to do with the secret
 * (keep, replace with an encrypted value, remove). Moving it elsewhere with the secret kept:
 * `secret_required` (422). A new SFTP host forgets the pinned host key unless one is given.
 * Emits `backup.destination_saved` with the changed fields and whether the secret changed; saving
 * the same again emits nothing.
 */
export const saveBackupDestination = defineCommand({
  name: 'backups.save_destination',
  input: z.strictObject({
    mode: z.enum(['create', 'update']),
    id: idInput,
    settings: destinationSettings,
    secret: secretChange,
  }),
  async run(tx, ctx, input, io): Promise<BackupDestinationResponse> {
    await refuseUnlessAdministrator(tx, ctx.actor);
    const companyId = ctx.actor.companyId;
    const existing = await lockDestinationToSave(tx, companyId, input);

    const fields = nextDestinationFields(existing, input.settings);
    refuseKeptSecretOnMove(existing, fields, input.secret);
    const oldSecret = existing?.secretEncrypted ?? null;
    const next: BackupDestinationRow = {
      id: input.id,
      companyId,
      kind: input.settings.kind,
      ...fields,
      secretEncrypted: nextSecret(oldSecret, input.secret),
      createdAt: existing?.createdAt ?? ctx.now,
      updatedAt: ctx.now,
    };

    const changes = differences(existing ? destinationFieldsOfRow(existing) : null, fields);
    const secret = secretEventValue(oldSecret, input.secret);
    const nothingChanged = Object.keys(changes.after).length === 0 && secret === 'unchanged';
    if (existing && nothingChanged) return backupDestinationResponseOf(existing);

    if (existing) {
      await tx.update(backupDestinations).set(next).where(eq(backupDestinations.id, input.id));
    } else {
      await tx.insert(backupDestinations).values(next);
    }
    io.emit({
      type: 'backup.destination_saved',
      entityType: 'company',
      entityId: companyId,
      payload: {
        destinationId: input.id,
        kind: next.kind,
        name: next.name,
        isNew: !existing,
        ...changes,
        secret,
      },
    });
    return backupDestinationResponseOf(next);
  },
});

/**
 * Removes a backup destination, and with it the record of its copies (the backups stay). Files
 * already copied there stay too: the app never deletes at a destination. Emits
 * `backup.destination_removed` with its settings, never its secret.
 */
export const removeBackupDestination = defineCommand({
  name: 'backups.remove_destination',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io): Promise<void> {
    await refuseUnlessAdministrator(tx, ctx.actor);
    const [existing] = await tx
      .select()
      .from(backupDestinations)
      .where(
        and(
          eq(backupDestinations.id, input.id),
          eq(backupDestinations.companyId, ctx.actor.companyId),
        ),
      )
      .for('update');
    if (!existing) throw new AppError('not_found', 404);

    await tx.delete(backupDestinations).where(eq(backupDestinations.id, existing.id));
    io.emit({
      type: 'backup.destination_removed',
      entityType: 'company',
      entityId: ctx.actor.companyId,
      payload: {
        destinationId: existing.id,
        kind: existing.kind,
        before: destinationFieldsOfRow(existing),
      },
    });
  },
});

// ---------------------------------------------------------------------------------------------
// Fazer backup agora, Excluir, Baixar

/**
 * "Fazer backup agora": queues a backup with what the settings include, for the worker to make
 * next (backup-runs.ts, `claimBackupRun`). Works while the schedule is off, but not without a key
 * (`public_key_required`), nor on settings of another server (`backups_paused`, ruling R21: the
 * worker would never make it). While one waits or runs, gives that one back and emits nothing;
 * otherwise emits `backup.requested`. `installationId`: this server's, as the caller read it.
 */
export const requestBackupRun = defineCommand({
  name: 'backups.request_run',
  input: z.strictObject({ installationId: idInput.nullable().optional() }),
  async run(tx, ctx, input, io): Promise<BackupRunResponse> {
    await refuseUnlessAdministrator(tx, ctx.actor);
    const companyId = ctx.actor.companyId;
    // The settings row orders two presses, and a press against the worker's claim.
    const [settings] = await tx
      .select()
      .from(companyBackupSettings)
      .where(eq(companyBackupSettings.companyId, companyId))
      .for('update');
    if (!settings || settings.publicKey === null) throw new AppError('public_key_required', 422);
    if (isRestoredCopy(settings, input.installationId ?? null)) {
      throw new AppError('backups_paused', 409);
    }

    const [pending] = await tx
      .select()
      .from(backupRuns)
      .where(
        and(eq(backupRuns.companyId, companyId), inArray(backupRuns.status, ['queued', 'running'])),
      )
      .orderBy(asc(backupRuns.createdAt))
      .limit(1);
    if (pending) return backupRunResponseOf(pending, []);

    const [queued] = await tx
      .insert(backupRuns)
      .values({
        id: newId(),
        companyId,
        trigger: 'manual',
        requestedById: ctx.actor.userId,
        status: 'queued',
        includesDatabase: settings.includesDatabase,
        includesFiles: settings.includesFiles,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      })
      .returning();
    io.emit({
      type: 'backup.requested',
      entityType: 'backup',
      entityId: queued!.id,
      payload: { includesDatabase: queued!.includesDatabase, includesFiles: queued!.includesFiles },
    });
    return backupRunResponseOf(queued!, []);
  },
});

/** The company's backup with that id whose file is on the server, locked; else `not_found`. */
async function lockKeptBackup(
  tx: Tx,
  companyId: string,
  id: string,
): Promise<BackupRunRow & { fileName: string }> {
  const [run] = await tx
    .select()
    .from(backupRuns)
    .where(and(eq(backupRuns.id, id), eq(backupRuns.companyId, companyId)))
    .for('update');
  if (!run || run.status !== 'succeeded' || run.deletedAt !== null || run.fileName === null) {
    throw new AppError('not_found', 404);
  }
  return { ...run, fileName: run.fileName };
}

/**
 * Excluir: marks the backup deleted by hand. The worker removes its file after commit, as with the
 * files of deleted tasks. Emits `backup.deleted` with its file name; its copies still waiting are
 * given up (`giveUpWaitingCopies`).
 */
export const deleteBackup = defineCommand({
  name: 'backups.delete',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io): Promise<BackupRunRow> {
    await refuseUnlessAdministrator(tx, ctx.actor);
    const run = await lockKeptBackup(tx, ctx.actor.companyId, input.id);

    const [deleted] = await tx
      .update(backupRuns)
      .set({
        deletedAt: ctx.now,
        deletedById: ctx.actor.userId,
        deleteReason: 'by_hand',
        updatedAt: ctx.now,
      })
      .where(eq(backupRuns.id, run.id))
      .returning();
    io.emit({
      type: 'backup.deleted',
      entityType: 'backup',
      entityId: run.id,
      payload: { fileName: run.fileName, reason: 'by_hand' },
    });
    await giveUpWaitingCopies(tx, ctx, io.emit, run.id);
    return deleted!;
  },
});

/**
 * Baixar: records who downloads which backup before the route streams its file, since a backup is
 * the whole company's data. Returns the backup, for its file name. Emits `backup.downloaded`.
 */
export const recordBackupDownload = defineCommand({
  name: 'backups.record_download',
  input: z.strictObject({ id: idInput }),
  async run(tx, ctx, input, io): Promise<BackupRunRow> {
    await refuseUnlessAdministrator(tx, ctx.actor);
    const run = await lockKeptBackup(tx, ctx.actor.companyId, input.id);

    io.emit({
      type: 'backup.downloaded',
      entityType: 'backup',
      entityId: run.id,
      payload: { fileName: run.fileName },
    });
    return run;
  },
});

// ---------------------------------------------------------------------------------------------
// Ativar backups neste servidor

/** More files than Manter could ever keep, and then some. */
const PRESENT_FILES_MAX = 10_000;

/**
 * "Ativar backups neste servidor" (ruling R21): the settings record another backups folder's id
 * (the database was restored or copied from another server, or this server's folder was made
 * again), so backups paused here. This records this server's id (`installationId`, the route read
 * it), ends the other folder's backups and takes off the list those whose file is not in this
 * server's folder (`presentFiles`, the route listed it, with sizes: a command touches no files;
 * `endOtherServersBackups`). The save time moves to now, so the "!" counts from here. The
 * destinations stay as they are. Emits `backup.installation_adopted`.
 * Settings that record no id yet are nobody's copy: the id is only recorded (and the event
 * emitted), the backups stay as they are. Settings that are this server's already change nothing
 * and emit nothing; no settings: `not_found`.
 */
export const adoptBackupInstallation = defineCommand({
  name: 'backups.adopt_installation',
  input: z.strictObject({
    installationId: idInput,
    presentFiles: z
      .array(
        z.strictObject({
          name: z.string().min(1).max(BACKUP_FILE_NAME_MAX),
          sizeBytes: z.number().int().min(0),
        }),
      )
      .max(PRESENT_FILES_MAX),
  }),
  async run(tx, ctx, input, io): Promise<AdoptBackupInstallationResponse> {
    await refuseUnlessAdministrator(tx, ctx.actor);
    const companyId = ctx.actor.companyId;
    const [settings] = await tx
      .select()
      .from(companyBackupSettings)
      .where(eq(companyBackupSettings.companyId, companyId))
      .for('update');
    if (!settings) throw new AppError('not_found', 404);
    if (settings.installationId === input.installationId) {
      return { runsNotOnThisServer: 0, runsInterrupted: 0 };
    }

    const isCopy = settings.installationId !== null;
    const ended = isCopy
      ? await endOtherServersBackups(tx, ctx, io.emit, companyId, input.presentFiles)
      : { runsNotOnThisServer: 0, runsInterrupted: 0 };
    await tx
      .update(companyBackupSettings)
      .set({
        installationId: input.installationId,
        // Only a copy's wait starts again: recording the first id leaves lateness as it was.
        updatedAt: isCopy ? ctx.now : settings.updatedAt,
      })
      .where(eq(companyBackupSettings.companyId, companyId));
    io.emit({
      type: 'backup.installation_adopted',
      entityType: 'company',
      entityId: companyId,
      payload: {
        installationId: input.installationId,
        previousInstallationId: settings.installationId,
        ...ended,
      },
    });
    return ended;
  },
});
