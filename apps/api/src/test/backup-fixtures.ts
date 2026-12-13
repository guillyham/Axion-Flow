// What the backup command tests share: a company with an Administrador, a Gestor and the system
// (the worker), a way to run a command as one of them at a fixed moment, test-only age keys, and
// finished backups written straight into the tables when a test needs one as its starting point.
import { backupRuns, companies, events, users, type Db } from '@rr/db';
import { builtInProfileIdFor } from '@rr/db/testing';
import { AppError, newId, type Actor, type BuiltInRole, type EventType } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import { executeCommand, type CommandDef } from '../commands/bus.js';
import { systemActor } from '../commands/companies.js';

/** The moment every command runs at, unless a test says otherwise. */
export const NOW = new Date('2026-12-13T12:00:00.000Z');

/**
 * Two real age public keys, so their checksum holds as saving checks it; their private keys were
 * thrown away when they were made, so nothing encrypted to them can be read.
 */
export const KEY_A = 'age1mezdjld9xplm0g40l5f5w05d4x7dtf5za68uxplcq8d2py8fegxsnwejer';
export const KEY_B = 'age1kt4p6wupp632trx9v42xjsxwzxh7vw4luaazgsl3jangdc83xf2s48pfpf';
/** KEY_A with one letter mistyped: the right letters and length, but the checksum fails. */
export const KEY_A_MISTYPED = 'age1mezdjld9xplm0g40l5f5w05d4x7dtf5za68uxplcq8d2py8fegxsnwejeq';

/** An SFTP host key fingerprint as `ssh-keygen -l` prints it. */
export const FINGERPRINT_A = `SHA256:${'A'.repeat(43)}`;
export const FINGERPRINT_B = `SHA256:${'B'.repeat(43)}`;

/**
 * The id of this server's backups folder (`.installation-id`, ruling R21), and another server's:
 * settings recorded with the other one are a database restored or copied here.
 */
export const SERVER_ID = newId();
export const OTHER_SERVER_ID = newId();

/** A test-only RR_SECRETS_KEY. */
export const TEST_SECRETS_KEY = '0123456789abcdef'.repeat(4);

/** Every day at 02:30, everything included: the settings most tests start from. */
export const dailySchedule = {
  isEnabled: true,
  scheduleWeekDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
  scheduleTimeOfDay: '02:30',
  keepBackupCount: 14,
  includesDatabase: true,
  includesFiles: true,
  publicKey: KEY_A,
};

export const s3Settings = {
  kind: 's3',
  name: 'Arquivo na nuvem',
  isEnabled: true,
  s3Endpoint: 'https://s3.example.test',
  s3Region: 'us-east-1',
  s3Bucket: 'backups-da-empresa',
  s3Prefix: 'axion',
  s3AccessKeyId: 'AKIAEXAMPLE',
} as const;

export const sftpSettings = {
  kind: 'sftp',
  name: 'NAS do escritório',
  isEnabled: true,
  sftpHost: 'nas.example.test',
  sftpPort: 22,
  sftpUsername: 'backup',
  sftpFolder: null,
  sftpAuthentication: 'password',
  sftpHostKeySha256: FINGERPRINT_A,
} as const;

export type BackupCompany = {
  companyId: string;
  admin: Actor;
  /** A Gestor: may do much, but not backups. */
  manager: Actor;
  system: Actor;
};

async function personWith(db: Db, companyId: string, role: BuiltInRole): Promise<Actor> {
  const id = newId();
  await db.insert(users).values({
    id,
    companyId,
    username: `pessoa-${id.toLowerCase()}`,
    name: `Pessoa ${role}`,
    role,
    profileId: await builtInProfileIdFor(db, companyId, role),
  });
  return { kind: 'user', id, companyId, userId: id, role };
}

/** A company of its own for each test, so tests never see each other's backups. */
export async function newBackupCompany(db: Db): Promise<BackupCompany> {
  const companyId = newId();
  await db.insert(companies).values({ id: companyId, name: 'Agência Fluxo', timezone: 'UTC' });
  return {
    companyId,
    admin: await personWith(db, companyId, 'admin'),
    manager: await personWith(db, companyId, 'manager'),
    system: systemActor(companyId),
  };
}

/** Runs a command as `actor` at `now`; returns its result. */
export async function runAs<I, O>(
  db: Db,
  actor: Actor,
  command: CommandDef<I, O>,
  input: unknown,
  now: Date = NOW,
): Promise<O> {
  return (await executeCommand(db, { actor, now }, command, input)).result;
}

/** The AppError a command refused with, as `{ code, status }`; null when it did not refuse. */
export async function refusalOf(
  attempt: Promise<unknown>,
): Promise<{ code: string; status: number } | null> {
  try {
    await attempt;
    return null;
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { code: error.code, status: error.status };
  }
}

/** The events of one type the company has, oldest first. */
export function eventsOf(db: Db, companyId: string, type: EventType) {
  return db
    .select()
    .from(events)
    .where(and(eq(events.companyId, companyId), eq(events.type, type)))
    .orderBy(asc(events.seq));
}

/**
 * A backup that finished well at `finishedAt`, written straight into `backup_runs` (the worker's
 * commands have tests of their own in backup-runs.test.ts).
 */
export async function insertFinishedBackup(
  db: Db,
  companyId: string,
  finishedAt: Date,
  publicKey: string = KEY_A,
) {
  const startedAt = new Date(finishedAt.getTime() - 60_000);
  const minutes = String(startedAt.getUTCMinutes()).padStart(2, '0');
  const hours = String(startedAt.getUTCHours()).padStart(2, '0');
  const day = startedAt.toISOString().slice(0, 10);
  const [run] = await db
    .insert(backupRuns)
    .values({
      companyId,
      trigger: 'schedule',
      status: 'succeeded',
      startedAt,
      finishedAt,
      includesDatabase: true,
      includesFiles: true,
      publicKey,
      fileName: `axion-flow-backup-${day}-${hours}${minutes}.tar`,
      sizeBytes: 4096,
      sha256: 'ab'.repeat(32),
      createdAt: startedAt,
      updatedAt: finishedAt,
    })
    .returning();
  return run!;
}
