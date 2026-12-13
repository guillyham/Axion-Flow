// Backups for the e2e run (settings-backups.spec.ts), seeded by api-server.ts through the same
// commands the app and the worker use. The e2e server runs no backup worker (nothing here may
// dump the throwaway database), so a finished backup is made by hand: a backup asked for, claimed
// and finished as the system, with a real file of known bytes in the e2e backups folder for Baixar.
//
// It also sets backups up in the other seeded companies, so their administrators see no backup
// "!" in the top bar and every other spec's top bar stays as it was; and one company's settings
// are recorded for another server, as a restored database's are (ruling R21).
//
// The e2e backups folder gets its id (`.installation-id`) here, as the worker's first pass would
// make it.
import { createHash, randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ensureInstallationId } from '@rr/api/src/backups/installation-id.js';
import { executeCommand } from '@rr/api/src/commands/bus.js';
import { claimBackupRun, finishBackupRun } from '@rr/api/src/commands/backup-runs.js';
import { requestBackupRun, saveBackupSettings } from '@rr/api/src/commands/backups.js';
import { systemActor } from '@rr/api/src/commands/companies.js';
import { actorFor, type TestUser } from '@rr/api/src/test/helpers.js';
import { companyBackupSettings, type Db } from '@rr/db';
import { newId } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { generateX25519Identity, identityToRecipient } from 'age-encryption';

export type BackupsSeed = {
  /** The administrator of a company of its own whose backups are switched off (the "!" shows). */
  admin: { username: string; password: string; name: string };
  member: { username: string; password: string; name: string };
  /** The finished backup's file, in the e2e backups folder. */
  fileName: string;
  sha256: string;
  /** The administrator of a company whose settings were made on another server (restored). */
  restoredAdmin: { username: string; password: string; name: string };
};

const EVERY_DAY = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;

/** A throwaway public key: its private key is never kept, nothing is ever encrypted with it. */
async function throwawayPublicKey(): Promise<string> {
  return identityToRecipient(await generateX25519Identity());
}

/** Backups on, every day, with a throwaway key: no "!" for `admin` until two days pass. */
export async function switchBackupsOn(db: Db, admin: TestUser): Promise<void> {
  await executeCommand(db, { actor: actorFor(admin), now: new Date() }, saveBackupSettings, {
    isEnabled: true,
    scheduleWeekDays: [...EVERY_DAY],
    scheduleTimeOfDay: '02:30',
    keepBackupCount: 14,
    includesDatabase: true,
    includesFiles: true,
    publicKey: await throwawayPublicKey(),
  });
}

/**
 * `admin`'s company: a key saved but backups switched off, and one finished backup whose file is
 * in `backupsDir`.
 */
export async function seedBackupCompany(
  db: Db,
  backupsDir: string,
  company: { admin: TestUser; member: TestUser },
  restored: { admin: TestUser },
): Promise<BackupsSeed> {
  const { admin, member } = company;
  const installationId = await ensureInstallationId(backupsDir);
  await seedRestoredCompany(db, restored.admin);
  const asAdmin = { actor: actorFor(admin), now: new Date() };
  await executeCommand(db, asAdmin, saveBackupSettings, {
    isEnabled: false,
    scheduleWeekDays: [...EVERY_DAY],
    scheduleTimeOfDay: '02:30',
    keepBackupCount: 14,
    includesDatabase: true,
    includesFiles: true,
    publicKey: await throwawayPublicKey(),
  });
  await executeCommand(db, asAdmin, requestBackupRun, {});

  const asSystem = { actor: systemActor(admin.companyId), now: new Date() };
  const { result: started } = await executeCommand(db, asSystem, claimBackupRun, {
    companyId: admin.companyId,
    installationId,
    leaseUntil: new Date(Date.now() + 10 * 60_000),
  });
  if (!started) throw new Error('e2e: the seeded backup could not be claimed');

  // Not a real backup, only bytes to download and compare; the name is the real pattern.
  const fileName = 'axion-flow-backup-2026-12-01-0230.tar';
  const bytes = Buffer.concat([Buffer.from('axion-flow e2e backup\n'), randomBytes(64 * 1024)]);
  await writeFile(join(backupsDir, fileName), bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await executeCommand(db, asSystem, finishBackupRun, {
    id: started.id,
    outcome: { status: 'succeeded', fileName, sizeBytes: bytes.length, sha256 },
  });

  return {
    admin: { username: admin.username, password: admin.password, name: admin.name },
    member: { username: member.username, password: member.password, name: member.name },
    fileName,
    sha256,
    restoredAdmin: {
      username: restored.admin.username,
      password: restored.admin.password,
      name: restored.admin.name,
    },
  };
}

/** Backups switched on in `admin`'s company, recorded for another server: a restored database. */
async function seedRestoredCompany(db: Db, admin: TestUser): Promise<void> {
  await switchBackupsOn(db, admin);
  await db
    .update(companyBackupSettings)
    .set({ installationId: newId() })
    .where(eq(companyBackupSettings.companyId, admin.companyId));
}
