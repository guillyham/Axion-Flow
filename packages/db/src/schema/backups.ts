import { ciVarchar as varchar } from './columns.js';
// Backups from Configurações › Backup (backups design, "Tables"; administrators only):
// - `company_backup_settings`: one row per company, like `company_email_settings`: the schedule,
//   how many backups the server keeps, what goes in, and the age public key they are encrypted
//   with. No row: nothing was saved yet, and no backup runs.
// - `backup_destinations`: the places each finished backup is copied to, S3-compatible storage or
//   an SFTP server, with only the columns of its kind set.
// - `backup_runs`: each backup, queued, running or finished, and what became of its file.
// - `backup_copies`: each backup's copy to each destination, with its attempts.
//
// `backup_destinations.secret_encrypted` is a secret column: the S3 secret access key or the SFTP
// password or private key, AES-256-GCM with the key in RR_SECRETS_KEY (apps/api/src/secrets.ts),
// never the secret itself. No `report_*` view reads these tables and the report reader has no
// grant on them (docs/database.md, "Tabelas sem visão").
import {
  backupCopyStatuses,
  backupDeleteReasons,
  backupDestinationKinds,
  backupRunStatuses,
  backupRunTriggers,
  backupSftpAuthentications,
  backupWeekDays,
  type BackupWeekDay,
} from '@rr/shared';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer as int,
  pgEnum,
  pgTable,
  primaryKey,
  time,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { at, ciTextArray, id, timestamps, ulid } from './columns.js';
import { companies, companyId, users } from './org.js';

export const backupDestinationsKindEnum = pgEnum(
  'backup_destinations_kind',
  backupDestinationKinds,
);
export const backupDestinationsSftpAuthenticationEnum = pgEnum(
  'backup_destinations_sftp_authentication',
  backupSftpAuthentications,
);
export const backupRunsTriggerEnum = pgEnum('backup_runs_trigger', backupRunTriggers);
export const backupRunsStatusEnum = pgEnum('backup_runs_status', backupRunStatuses);
export const backupRunsDeleteReasonEnum = pgEnum('backup_runs_delete_reason', backupDeleteReasons);
export const backupCopiesStatusEnum = pgEnum('backup_copies_status', backupCopyStatuses);

/** `'monday', 'tuesday', …` written into SQL, for the check on the schedule's days. */
const weekDayList = sql.raw(backupWeekDays.map((day) => `'${day}'`).join(', '));

export const companyBackupSettings = pgTable(
  'company_backup_settings',
  {
    companyId: ulid('company_id')
      .primaryKey()
      .references(() => companies.id),
    /** Ligado: off keeps the settings but no scheduled backup runs. Needs a public key. */
    isEnabled: boolean('is_enabled').notNull(),
    /** Dias: the week days a backup runs, by name (`monday` … `sunday`). */
    scheduleWeekDays: ciTextArray('schedule_week_days').$type<BackupWeekDay[]>().notNull(),
    /** Hora: when on those days, in the company's time zone (`companies.timezone`). */
    scheduleTimeOfDay: time('schedule_time_of_day').notNull(),
    /** Manter: how many successful backups the server keeps; older files are deleted. */
    keepBackupCount: int('keep_backup_count').notNull(),
    includesDatabase: boolean('includes_database').notNull(),
    /** The uploaded files folder (RR_FILES_DIR). */
    includesFiles: boolean('includes_files').notNull(),
    /** The age public key (`age1…`) new backups are encrypted with; null: none saved yet. */
    publicKey: varchar('public_key', { length: 128 }),
    /**
     * The newest scheduled time a backup was started for, so a slot runs once, and a slot missed
     * while the worker was down runs once when it is back, not once per missed slot.
     */
    lastScheduledSlotAt: at('last_scheduled_slot_at'),
    /**
     * The server these settings run on: the id in its backups folder (`.installation-id`, made by
     * the worker), set when backups are first switched on or first claimed. A database restored
     * or copied to another server keeps the first one's, so there backups pause, never writing to
     * the first server's destinations, until "Ativar backups neste servidor" (ruling R21). Null:
     * not set yet.
     */
    installationId: ulid('installation_id'),
    ...timestamps(),
  },
  (t) => [
    // At least one day, each of them one of the seven. (A day twice is refused by the request's
    // schema: a check cannot look inside the array for that without a subquery.)
    check(
      'company_backup_settings_week_days_check',
      sql`cardinality(${t.scheduleWeekDays}) >= 1 AND ${t.scheduleWeekDays} <@ ARRAY[${weekDayList}]::text[] COLLATE "C"`,
    ),
    // BACKUP_KEEP_COUNT_MIN and BACKUP_KEEP_COUNT_MAX of @rr/shared.
    check(
      'company_backup_settings_keep_backup_count_check',
      sql`${t.keepBackupCount} BETWEEN 1 AND 365`,
    ),
    check(
      'company_backup_settings_enabled_key_check',
      sql`NOT ${t.isEnabled} OR ${t.publicKey} IS NOT NULL`,
    ),
    check(
      'company_backup_settings_includes_check',
      sql`${t.includesDatabase} OR ${t.includesFiles}`,
    ),
  ],
);

export const backupDestinations = pgTable(
  'backup_destinations',
  {
    /** Made by the route before the command, since the secret is encrypted for this id. */
    id: id(),
    companyId: companyId(),
    kind: backupDestinationsKindEnum('kind').notNull(),
    /** What the administrator calls it ("NAS do escritório"). */
    name: varchar('name', { length: 100 }).notNull(),
    /** Off: kept, but backups are not copied there. */
    isEnabled: boolean('is_enabled').notNull(),
    // S3-compatible storage: set on `s3` destinations only.
    s3Endpoint: varchar('s3_endpoint', { length: 2048 }),
    s3Region: varchar('s3_region', { length: 64 }),
    s3Bucket: varchar('s3_bucket', { length: 255 }),
    /** The folder inside the bucket; null: the bucket's top. */
    s3Prefix: varchar('s3_prefix', { length: 1024 }),
    s3AccessKeyId: varchar('s3_access_key_id', { length: 255 }),
    // SFTP: set on `sftp` destinations only.
    sftpHost: varchar('sftp_host', { length: 255 }),
    sftpPort: int('sftp_port'),
    sftpUsername: varchar('sftp_username', { length: 255 }),
    /** Null: the login's own folder. */
    sftpFolder: varchar('sftp_folder', { length: 1024 }),
    /** Whether the secret is a password or a private key. */
    sftpAuthentication: backupDestinationsSftpAuthenticationEnum('sftp_authentication'),
    /**
     * The server's key fingerprint pinned when saving (`SHA256:…`, as `ssh-keygen -l` prints
     * it); a copy to a server showing another key fails. Null until one is saved.
     */
    sftpHostKeySha256: varchar('sftp_host_key_sha256', { length: 100 }),
    /** `v1.<iv>.<tag>.<ciphertext>` in base64url; null when no secret is saved. */
    secretEncrypted: varchar('secret_encrypted', { length: 16384 }),
    ...timestamps(),
  },
  (t) => [
    // One S3 and one SFTP destination per company at most: the tab has one button for each. Also
    // the index for a company's destinations.
    uniqueIndex('backup_destinations_one_per_kind_idx').on(t.companyId, t.kind),
    // Each kind has its own settings and none of the other's, so a row always reads as one kind.
    check(
      'backup_destinations_kind_settings_check',
      sql`(${t.kind} = 's3'
        AND ${t.s3Endpoint} IS NOT NULL AND ${t.s3Region} IS NOT NULL
        AND ${t.s3Bucket} IS NOT NULL AND ${t.s3AccessKeyId} IS NOT NULL
        AND ${t.sftpHost} IS NULL AND ${t.sftpPort} IS NULL AND ${t.sftpUsername} IS NULL
        AND ${t.sftpFolder} IS NULL AND ${t.sftpAuthentication} IS NULL
        AND ${t.sftpHostKeySha256} IS NULL)
      OR (${t.kind} = 'sftp'
        AND ${t.sftpHost} IS NOT NULL AND ${t.sftpPort} IS NOT NULL
        AND ${t.sftpUsername} IS NOT NULL AND ${t.sftpAuthentication} IS NOT NULL
        AND ${t.s3Endpoint} IS NULL AND ${t.s3Region} IS NULL AND ${t.s3Bucket} IS NULL
        AND ${t.s3Prefix} IS NULL AND ${t.s3AccessKeyId} IS NULL)`,
    ),
  ],
);

export const backupRuns = pgTable(
  'backup_runs',
  {
    id: id(),
    companyId: companyId(),
    trigger: backupRunsTriggerEnum('trigger').notNull(),
    /** Who pressed "Fazer backup agora"; null for a scheduled one, or a person since removed. */
    requestedById: ulid('requested_by_id').references(() => users.id, { onDelete: 'set null' }),
    status: backupRunsStatusEnum('status').notNull(),
    /** While running: the worker holds it until then; past it, the run counts as interrupted. */
    leaseUntil: at('lease_until'),
    startedAt: at('started_at'),
    finishedAt: at('finished_at'),
    /** What went in, from the settings when the backup was queued. */
    includesDatabase: boolean('includes_database').notNull(),
    includesFiles: boolean('includes_files').notNull(),
    /** The age public key it was encrypted with; null while queued. Older keys open older ones. */
    publicKey: varchar('public_key', { length: 128 }),
    /** `axion-flow-backup-YYYY-MM-DD-HHmm.tar` on the backup volume, once it succeeded. */
    fileName: varchar('file_name', { length: 255 }),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    /** The file's SHA-256, in hex. */
    sha256: varchar('sha256', { length: 64 }),
    /** Why it failed: a code of `backupErrorCodes`, and a short message for the logs. */
    errorCode: varchar('error_code', { length: 64 }),
    errorMessage: varchar('error_message', { length: 500 }),
    /**
     * When its file was removed from the server, by whom (null for retention) and why; for
     * `not_on_this_server`, when "Ativar backups neste servidor" found it is another server's.
     */
    deletedAt: at('deleted_at'),
    deletedById: ulid('deleted_by_id').references(() => users.id, { onDelete: 'set null' }),
    deleteReason: backupRunsDeleteReasonEnum('delete_reason'),
    ...timestamps(),
  },
  (t) => [
    // One backup at a time per company: a second worker cannot start another.
    uniqueIndex('backup_runs_one_running_per_company_idx')
      .on(t.companyId)
      .where(sql`${t.status} = 'running'`),
    // The list on the screen, newest first.
    index('backup_runs_company_id_created_at_idx').on(t.companyId, t.createdAt.desc()),
    // Each status has what it promises: a running backup its lease and key, a finished one its
    // file or its reason.
    check(
      'backup_runs_status_check',
      sql`(${t.status} <> 'running'
          OR (${t.startedAt} IS NOT NULL AND ${t.leaseUntil} IS NOT NULL AND ${t.publicKey} IS NOT NULL))
        AND (${t.status} <> 'succeeded'
          OR (${t.finishedAt} IS NOT NULL AND ${t.fileName} IS NOT NULL
            AND ${t.sizeBytes} IS NOT NULL AND ${t.sha256} IS NOT NULL))
        AND (${t.status} <> 'failed' OR (${t.finishedAt} IS NOT NULL AND ${t.errorCode} IS NOT NULL))`,
    ),
    check(
      'backup_runs_deletion_check',
      sql`(${t.deletedAt} IS NULL) = (${t.deleteReason} IS NULL)`,
    ),
  ],
);

export const backupCopies = pgTable(
  'backup_copies',
  {
    runId: ulid('run_id')
      .notNull()
      .references(() => backupRuns.id),
    /** A removed destination takes its copies' rows with it; the backup stays. */
    destinationId: ulid('destination_id')
      .notNull()
      .references(() => backupDestinations.id, { onDelete: 'cascade' }),
    status: backupCopiesStatusEnum('status').notNull(),
    attemptCount: int('attempt_count').notNull().default(0),
    /**
     * While pending: when the next attempt is due; while an attempt is in flight, the end of the
     * worker's hold on it (claimBackupCopy), hours ahead. Not a time to show as "next attempt".
     */
    nextAttemptAt: at('next_attempt_at'),
    finishedAt: at('finished_at'),
    errorCode: varchar('error_code', { length: 64 }),
    errorMessage: varchar('error_message', { length: 500 }),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.destinationId] }),
    index('backup_copies_destination_id_idx').on(t.destinationId),
    // The copies the worker has to try next.
    index('backup_copies_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'pending'`),
    check('backup_copies_attempt_count_check', sql`${t.attemptCount} >= 0`),
    check(
      'backup_copies_status_check',
      sql`(${t.status} = 'pending' OR ${t.finishedAt} IS NOT NULL)
        AND (${t.status} <> 'failed' OR ${t.errorCode} IS NOT NULL)`,
    ),
  ],
);
