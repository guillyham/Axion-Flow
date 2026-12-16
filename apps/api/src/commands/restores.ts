// What a restored database needs before people come back to it (restore design, 2026-12-16): only
// the restore program runs this, once the backup's tables are in place and migrated. The database
// is as it was when the backup was made; this makes it right for now and for this server.
import { backupRuns, companyBackupSettings, sessions, users, webhookDeliveries } from '@rr/db';
import { BACKUP_FILE_NAME_MAX, idInput } from '@rr/shared';
import { eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { BackupRunRow } from './backup-overview.js';
import { endOtherServersBackups } from './backup-runs.js';
import { defineCommand } from './bus.js';

const restored = {
  restoreId: idInput,
  fileName: z.string().min(1).max(BACKUP_FILE_NAME_MAX),
  backupCreatedAt: z.iso.datetime(),
  includesFiles: z.boolean(),
  restoredByName: z.string().min(1),
};

/** Attachments restored alone: they change no row, so only the history says it. */
export const recordFilesRestore = defineCommand({
  name: 'restores.record_files',
  input: z.strictObject(restored),
  async run(_tx, _ctx, input, io): Promise<void> {
    const { restoreId, ...payload } = input;
    io.emit({
      type: 'backup.restored',
      entityType: 'backup',
      entityId: restoreId,
      payload: { ...payload, includesDatabase: false, safetyBackupFileName: null },
    });
  },
});

/**
 * - Everyone signs in again: the sessions are from the day of the backup, some ended since.
 * - Webhook deliveries still waiting are given up: they were sent, or are another server's.
 * - The list of backups goes on as it was before the restore (`keptRuns`, each with its file here),
 *   and what the backup lists that has no file here leaves it.
 * - The schedule counts from now, or it would make the backup of a time long past at once.
 */
export const settleRestoredDatabase = defineCommand({
  name: 'restores.settle_database',
  input: z.strictObject({
    ...restored,
    safetyBackupFileName: z.string().max(BACKUP_FILE_NAME_MAX).nullable(),
    keptRuns: z.array(z.custom<BackupRunRow>()),
  }),
  async run(tx, ctx, input, io): Promise<void> {
    const { restoreId, keptRuns, ...payload } = input;
    const companyId = ctx.actor.companyId;
    await tx
      .update(sessions)
      .set({ revokedAt: ctx.now, updatedAt: ctx.now })
      .where(isNull(sessions.revokedAt));
    await tx
      .update(webhookDeliveries)
      .set({ status: 'skipped', completedAt: ctx.now, leaseUntil: null, attemptToken: null })
      .where(inArray(webhookDeliveries.status, ['queued', 'sending']));

    const people = new Set((await tx.select({ id: users.id }).from(users)).map(({ id }) => id));
    for (const run of keptRuns) {
      const { id, requestedById, ...rest } = run;
      const asked = requestedById !== null && people.has(requestedById) ? requestedById : null;
      const row = { ...rest, companyId, requestedById: asked };
      await tx
        .insert(backupRuns)
        .values({ id, ...row })
        .onConflictDoUpdate({ target: backupRuns.id, set: row });
    }
    const filesHere = keptRuns.map((run) => ({ name: run.fileName!, sizeBytes: run.sizeBytes! }));
    await endOtherServersBackups(tx, ctx, io.emit, companyId, filesHere);

    const [settings] = await tx
      .select({ updatedAt: companyBackupSettings.updatedAt })
      .from(companyBackupSettings)
      .where(eq(companyBackupSettings.companyId, companyId))
      .for('update');
    if (settings)
      await tx
        .update(companyBackupSettings)
        .set({ lastScheduledSlotAt: ctx.now, updatedAt: settings.updatedAt })
        .where(eq(companyBackupSettings.companyId, companyId));
    io.emit({
      type: 'backup.restored',
      entityType: 'backup',
      entityId: restoreId,
      payload: { ...payload, includesDatabase: true },
    });
  },
});
