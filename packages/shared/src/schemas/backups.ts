// Backups from Configurações › Backup (backups design, approved 2026-12-13): the company's
// schedule and encryption key, the places a copy of each backup goes (S3-compatible storage or an
// SFTP server), and the backups made. Administrators only.
//
// Secrets go one way, as in the E-mail tab: a save may carry a destination's secret (the S3 secret
// access key, or the SFTP password or private key), an answer never does; it says only whether
// one is saved (`hasSecret`). The encryption key is the age public key only: the private key never
// leaves the administrator's browser.
import { z } from 'zod';
import { textInput } from '../text.js';
import { idInput } from './common.js';
import { clockTimeInput, weekdays, type Weekday } from './work-schedule.js';

/** The days a backup runs, Monday first, as the schedule shows and stores them. */
export const backupWeekDays = weekdays;
export type BackupWeekDay = Weekday;

/** Where a copy of each backup goes, besides this server's own backup volume. */
export const backupDestinationKinds = ['s3', 'sftp'] as const;
export type BackupDestinationKind = (typeof backupDestinationKinds)[number];

/** How the app logs in to an SFTP server; the password or the private key is the secret. */
export const backupSftpAuthentications = ['password', 'private_key'] as const;
export type BackupSftpAuthentication = (typeof backupSftpAuthentications)[number];

/** What started a backup: the schedule, or someone pressing "Fazer backup agora". */
export const backupRunTriggers = ['schedule', 'manual'] as const;
export type BackupRunTrigger = (typeof backupRunTriggers)[number];

export const backupRunStatuses = ['queued', 'running', 'succeeded', 'failed'] as const;
export type BackupRunStatus = (typeof backupRunStatuses)[number];

/** A copy of a finished backup to one destination: waiting (or between attempts), done, given up. */
export const backupCopyStatuses = ['pending', 'succeeded', 'failed'] as const;
export type BackupCopyStatus = (typeof backupCopyStatuses)[number];

/**
 * Why a backup no longer counts as on this server: Excluir, keeping only the newest ones, or
 * `not_on_this_server`: the database was restored or copied from another server, and "Ativar
 * backups neste servidor" found no file of this backup here (it is the other server's).
 */
export const backupDeleteReasons = ['by_hand', 'retention', 'not_on_this_server'] as const;
export type BackupDeleteReason = (typeof backupDeleteReasons)[number];

/**
 * Why a backup or a copy failed, as a code the screen shows in pt-BR; the stored message beside it
 * is short English for whoever reads the logs, never a raw transport error or a credential.
 * - `multiple_companies`: the database holds more than one company, and a backup is the whole
 *   database, so it refuses to make one.
 * - `not_enough_space`: the backup volume has less free space than twice the last backup.
 * - `pg_dump_missing`: no installed pg_dump is as new as the PostgreSQL server.
 * - `dump_failed`, `files_failed`: reading the database or the uploaded files failed.
 * - `write_failed`: writing the file on the backup volume failed.
 * - `interrupted`: the worker stopped during the backup (or a copy, which is then tried again).
 * - `public_key_required`: the key was removed while the backup waited to start, so nothing could
 *   encrypt it.
 * - `backup_deleted`: a copy still waiting when its backup was deleted (Excluir, or Manter).
 * - `destination_disabled`: a copy still waiting when its destination was switched off.
 * - `secret_unreadable`: the destination's saved secret cannot be decrypted (RR_SECRETS_KEY
 *   changed).
 * - `address_not_allowed`: the destination is on a loopback or link-local (cloud metadata)
 *   address, which this server does not connect to (RR_BACKUPS_ALLOW_LOCAL).
 * - `not_reachable`, `timeout`: the destination did not answer, or answered too slowly.
 * - `authentication_failed`: the login or the key was refused.
 * - `host_key_changed`: the SFTP server's key is not the one saved ("a chave do servidor mudou").
 * - `bucket_not_found`: the S3 bucket does not exist.
 * - `write_refused`: the destination would not take the file (permissions, quota).
 * - `conditional_write_unsupported`: the S3 service refuses `If-None-Match: *` (HTTP 501), with
 *   which every upload asks it never to replace an object (ruling R21).
 * - `unexpected`: anything else.
 */
export const backupErrorCodes = [
  'multiple_companies',
  'not_enough_space',
  'pg_dump_missing',
  'dump_failed',
  'files_failed',
  'write_failed',
  'interrupted',
  'public_key_required',
  'backup_deleted',
  'destination_disabled',
  'secret_unreadable',
  'address_not_allowed',
  'not_reachable',
  'timeout',
  'authentication_failed',
  'host_key_changed',
  'bucket_not_found',
  'write_refused',
  'conditional_write_unsupported',
  'unexpected',
] as const;
export type BackupErrorCode = (typeof backupErrorCodes)[number];

/**
 * What the top bar's "!" tells an administrator (backups design, "Alerts"): backups are not set
 * up (no key, or switched off), the last good one is older than the schedule allows, or the last
 * backup or one of its copies failed. `restored_copy` (ruling R21): the database was restored or
 * copied from another server, so backups are paused until an administrator turns them on here,
 * since they would go to the other server's destinations.
 */
export const backupProblems = ['not_configured', 'overdue', 'failed', 'restored_copy'] as const;
export type BackupProblem = (typeof backupProblems)[number];

export const BACKUP_KEEP_COUNT_MIN = 1;
export const BACKUP_KEEP_COUNT_MAX = 365;
/** An age X25519 public key is 62 characters; the column leaves room. */
export const BACKUP_PUBLIC_KEY_MAX = 128;
export const BACKUP_DESTINATION_NAME_MAX = 100;
export const S3_ENDPOINT_MAX = 2048;
export const S3_REGION_MAX = 64;
export const S3_BUCKET_MAX = 255;
export const S3_PREFIX_MAX = 1024;
export const S3_ACCESS_KEY_ID_MAX = 255;
export const SFTP_HOST_MAX = 255;
export const SFTP_USERNAME_MAX = 255;
export const SFTP_FOLDER_MAX = 1024;
export const SFTP_HOST_KEY_MAX = 100;
/** Long enough for a pasted 4096-bit RSA private key. */
export const BACKUP_SECRET_MAX = 10_000;
export const BACKUP_FILE_NAME_MAX = 255;
export const BACKUP_ERROR_MESSAGE_MAX = 500;

/** A new install's settings (backups design, "Running it"): off until a key is saved. */
export const defaultBackupSettings: Omit<BackupSettingsResponse, 'isSaved' | 'updatedAt'> = {
  isEnabled: false,
  scheduleWeekDays: [...backupWeekDays],
  scheduleTimeOfDay: '02:30',
  keepBackupCount: 14,
  includesDatabase: true,
  includesFiles: true,
  publicKey: null,
};

/** An age public key as `age-keygen` prints it: `age1` and 58 bech32 characters, lower case. */
export const AGE_PUBLIC_KEY_PATTERN = /^age1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}$/;

/**
 * An SFTP server's key fingerprint as `ssh-keygen -l` prints it, so an administrator can compare
 * it with the server's: `SHA256:` and the unpadded base64 of the key's SHA-256.
 */
export const SFTP_HOST_KEY_PATTERN = /^SHA256:[A-Za-z0-9+/]{43}$/;

const agePublicKey = textInput({ min: 1, max: BACKUP_PUBLIC_KEY_MAX }).refine(
  (value) => AGE_PUBLIC_KEY_PATTERN.test(value),
  'Use an age public key (age1…)',
);

/** A host name or an IP address: no spaces, no scheme (`nas.empresa.com`, not `sftp://…`). */
const sftpHostInput = textInput({ min: 1, max: SFTP_HOST_MAX }).refine(
  (value) => /^[A-Za-z0-9.\-:[\]]+$/.test(value),
  'Use a host name like nas.empresa.com',
);

/**
 * The S3 service's address, `https://…` (or `http://` on an office network). No login, query or
 * fragment in it: the address is recorded in the history, and credentials belong in their fields.
 */
const s3EndpointInput = z
  .url({ protocol: /^https?$/ })
  .max(S3_ENDPOINT_MAX)
  .refine((value) => {
    const url = new URL(value);
    return url.username === '' && url.password === '' && url.search === '' && url.hash === '';
  }, 'Use only the address, like https://s3.empresa.com');

/** A name with no spaces, as S3 buckets and access key ids are. */
function wordInput(max: number) {
  return textInput({ min: 1, max }).refine(
    (value) => !/\s/.test(value),
    'Spaces are not allowed here',
  );
}

const portInput = z.number().int().min(1).max(65535);

/**
 * Salvar on Agenda, Manter, Incluir and the key. `publicKey`: left out keeps the saved one, a key
 * replaces it, null removes it, which only backups switched off may do: nothing could encrypt them.
 * Switched on with the key left out, the command checks a key is saved (`public_key_required`).
 * Something must be included.
 */
export const saveBackupSettingsBody = z
  .strictObject({
    isEnabled: z.boolean(),
    scheduleWeekDays: z
      .array(z.enum(backupWeekDays))
      .min(1)
      .refine((days) => new Set(days).size === days.length, 'Each day once'),
    scheduleTimeOfDay: clockTimeInput,
    keepBackupCount: z.number().int().min(BACKUP_KEEP_COUNT_MIN).max(BACKUP_KEEP_COUNT_MAX),
    includesDatabase: z.boolean(),
    includesFiles: z.boolean(),
    publicKey: agePublicKey.nullable().optional(),
  })
  .refine((body) => body.includesDatabase || body.includesFiles, {
    error: 'Include the database, the files or both',
  })
  .refine((body) => !(body.isEnabled && body.publicKey === null), {
    error: 'Backups cannot be on without a key',
    path: ['publicKey'],
  });
export type SaveBackupSettingsBody = z.infer<typeof saveBackupSettingsBody>;

/** What the tab shows. `isSaved` false: nothing was ever saved, the fields are the defaults. */
export const backupSettingsResponse = z.object({
  isSaved: z.boolean(),
  isEnabled: z.boolean(),
  scheduleWeekDays: z.array(z.enum(backupWeekDays)),
  /** `HH:MM`, in the company's time zone. */
  scheduleTimeOfDay: z.string(),
  keepBackupCount: z.number().int(),
  includesDatabase: z.boolean(),
  includesFiles: z.boolean(),
  publicKey: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type BackupSettingsResponse = z.infer<typeof backupSettingsResponse>;

/**
 * `secret`: left out keeps the saved one, a string replaces it, null removes it. Never cleaned or
 * trimmed: a secret is exactly what was typed or pasted.
 */
const destinationBodyFields = {
  name: textInput({ min: 1, max: BACKUP_DESTINATION_NAME_MAX }),
  isEnabled: z.boolean(),
  secret: z.string().min(1).max(BACKUP_SECRET_MAX).nullable().optional(),
};

const s3DestinationBody = z.strictObject({
  kind: z.literal('s3'),
  ...destinationBodyFields,
  s3Endpoint: s3EndpointInput,
  s3Region: wordInput(S3_REGION_MAX),
  s3Bucket: wordInput(S3_BUCKET_MAX),
  /** The folder inside the bucket; null: the bucket's top. */
  s3Prefix: textInput({ min: 1, max: S3_PREFIX_MAX }).nullable(),
  s3AccessKeyId: wordInput(S3_ACCESS_KEY_ID_MAX),
});

const sftpDestinationBody = z.strictObject({
  kind: z.literal('sftp'),
  ...destinationBodyFields,
  sftpHost: sftpHostInput,
  sftpPort: portInput,
  sftpUsername: textInput({ min: 1, max: SFTP_USERNAME_MAX }),
  /** Null: the login's own folder. */
  sftpFolder: textInput({ min: 1, max: SFTP_FOLDER_MAX }).nullable(),
  sftpAuthentication: z.enum(backupSftpAuthentications),
  /** The fingerprint Testar conexão showed, to pin; left out keeps the saved one. */
  sftpHostKeySha256: z.string().regex(SFTP_HOST_KEY_PATTERN).nullable().optional(),
});

/** Salvar on a destination's settings. The id is the route's, never the body's. */
export const saveBackupDestinationBody = z.discriminatedUnion('kind', [
  s3DestinationBody,
  sftpDestinationBody,
]);
export type SaveBackupDestinationBody = z.infer<typeof saveBackupDestinationBody>;

/**
 * Testar conexão on a destination as typed in the form, saved or not. `id`: the saved destination
 * being edited, whose saved secret is used when the body carries none. A test needs no name and
 * does not care whether the destination is switched on.
 */
export const testBackupDestinationBody = z.discriminatedUnion('kind', [
  s3DestinationBody.extend({ id: idInput.optional() }).partial({ name: true, isEnabled: true }),
  sftpDestinationBody.extend({ id: idInput.optional() }).partial({ name: true, isEnabled: true }),
]);
export type TestBackupDestinationBody = z.infer<typeof testBackupDestinationBody>;

/**
 * Always answered with 200. `hostKeySha256`: the SFTP server's key, to pin (also on
 * `host_key_changed`, where it is the new one). `testFileLeft`: the test file could not be removed.
 */
export const testBackupDestinationResponse = z.union([
  z.object({
    ok: z.literal(true),
    hostKeySha256: z.string().optional(),
    testFileLeft: z.boolean().optional(),
  }),
  z.object({
    ok: z.literal(false),
    code: z.enum(backupErrorCodes),
    hostKeySha256: z.string().optional(),
  }),
]);
export type TestBackupDestinationResponse = z.infer<typeof testBackupDestinationResponse>;

const destinationResponseFields = {
  id: z.string(),
  name: z.string(),
  isEnabled: z.boolean(),
  hasSecret: z.boolean(),
  updatedAt: z.string(),
};

export const backupDestinationResponse = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('s3'),
    ...destinationResponseFields,
    s3Endpoint: z.string(),
    s3Region: z.string(),
    s3Bucket: z.string(),
    s3Prefix: z.string().nullable(),
    s3AccessKeyId: z.string(),
  }),
  z.object({
    kind: z.literal('sftp'),
    ...destinationResponseFields,
    sftpHost: z.string(),
    sftpPort: z.number().int(),
    sftpUsername: z.string(),
    sftpFolder: z.string().nullable(),
    sftpAuthentication: z.enum(backupSftpAuthentications),
    sftpHostKeySha256: z.string().nullable(),
  }),
]);
export type BackupDestinationResponse = z.infer<typeof backupDestinationResponse>;

/** How the copy of a backup to one destination went. */
export const backupCopyResponse = z.object({
  destinationId: z.string(),
  status: z.enum(backupCopyStatuses),
  errorCode: z.enum(backupErrorCodes).nullable(),
});
export type BackupCopyResponse = z.infer<typeof backupCopyResponse>;

/**
 * One backup. `publicKey`: the key it was encrypted with (null while queued), so the screen can
 * say which older backups need an older key. `fileName`, `sizeBytes`, `sha256`: once it succeeded.
 */
export const backupRunResponse = z.object({
  id: z.string(),
  trigger: z.enum(backupRunTriggers),
  status: z.enum(backupRunStatuses),
  requestedById: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  includesDatabase: z.boolean(),
  includesFiles: z.boolean(),
  publicKey: z.string().nullable(),
  fileName: z.string().nullable(),
  sizeBytes: z.number().int().nullable(),
  sha256: z.string().nullable(),
  errorCode: z.enum(backupErrorCodes).nullable(),
  errorMessage: z.string().nullable(),
  copies: z.array(backupCopyResponse),
});
export type BackupRunResponse = z.infer<typeof backupRunResponse>;

/**
 * How far the backup being made has got. `percent` (0 to 99) and `expectedBytes` (of this stage)
 * are estimates, null while there is nothing to estimate from: the first backup's database.
 */
export const backupProgress = z.object({
  stage: z.enum(['database', 'files', 'joining']),
  stageNumber: z.number().int(),
  stageCount: z.number().int(),
  writtenBytes: z.number().int(),
  expectedBytes: z.number().int().nullable(),
  percent: z.number().int().min(0).max(99).nullable(),
});
export type BackupProgress = z.infer<typeof backupProgress>;

/**
 * Configurações › Backup in one answer. `runs`: the backups kept on this server, newest first.
 * `lastRun`: the newest backup whatever its outcome. `progress`: how far it has got, null unless it
 * is running. `serverSpace`: the backup volume, null when
 * it cannot be read. `isRestoredCopy`: the settings were made on another server (ruling R21), so
 * nothing runs or is copied until "Ativar backups neste servidor".
 */
export const backupOverviewResponse = z.object({
  isRestoredCopy: z.boolean(),
  settings: backupSettingsResponse,
  destinations: z.array(backupDestinationResponse),
  runs: z.array(backupRunResponse),
  lastRun: backupRunResponse.nullable(),
  progress: backupProgress.nullable(),
  serverSpace: z.object({ usedBytes: z.number().int(), freeBytes: z.number().int() }).nullable(),
  /** Whether this server has the program that restores backups (RR_RESTORE_URL). */
  canRestore: z.boolean(),
});
export type BackupOverview = z.infer<typeof backupOverviewResponse>;

/** What "Ativar backups neste servidor" did: the backups it took off the list, and ended. */
export const adoptBackupInstallationResponse = z.object({
  runsNotOnThisServer: z.number().int(),
  runsInterrupted: z.number().int(),
});
export type AdoptBackupInstallationResponse = z.infer<typeof adoptBackupInstallationResponse>;
