// Restaurar backup (restore design, 2026-12-16): a downloaded backup is sent to the server, checked
// and put in place of the company's data. Administrators only, from the browser. The private key
// never gets here: the browser opens each part's header with it and sends that part's one-time key.
import { z } from 'zod';
import { backupPartNames } from '../backup-layout.js';
import { AGE_PUBLIC_KEY_PATTERN } from './backups.js';
import { idInput } from './common.js';

/** How much of the file goes in one request: under the web server's 10 MB for the api. */
export const RESTORE_PIECE_BYTES = 8 * 1024 * 1024;

/** What the person types before Restaurar can be pressed. */
export const RESTORE_CONFIRMATION = 'RESTAURAR';

export const restorePhases = [
  'uploading',
  'checking',
  'ready',
  'refused',
  'running',
  'succeeded',
  'failed',
] as const;
export type RestorePhase = (typeof restorePhases)[number];

/** Why a file is not accepted: found before anything here is touched. */
export const restoreRefusalCodes = [
  'not_a_backup',
  'incomplete',
  'damaged',
  'wrong_key',
  'newer_version',
  'unreadable_database',
  'several_companies',
  'no_space',
  'check_failed',
] as const;
export type RestoreRefusalCode = (typeof restoreRefusalCodes)[number];

export const restoreStages = ['safety_backup', 'files', 'database', 'finishing'] as const;
export type RestoreStage = (typeof restoreStages)[number];

/** Why a restore stopped. `interrupted`: its program was stopped (a restart of the server). */
export const restoreFailureCodes = [
  'safety_backup_failed',
  'files_failed',
  'database_failed',
  'finishing_failed',
  'interrupted',
] as const;
export type RestoreFailureCode = (typeof restoreFailureCodes)[number];

/** How many of each thing: what the person compares before choosing. */
export const restoreCounts = z.object({
  people: z.number().int(),
  clients: z.number().int(),
  projects: z.number().int(),
  boards: z.number().int(),
  tasks: z.number().int(),
  timeEntries: z.number().int(),
  attachments: z.number().int(),
});
export type RestoreCounts = z.infer<typeof restoreCounts>;

export const restoreOverview = z.object({
  /** When the backup was made: what was done here after it is lost. */
  createdAt: z.string(),
  includes: z.object({ database: z.boolean(), files: z.boolean() }),
  /** Null when the backup has no database. */
  inBackup: restoreCounts.nullable(),
  /** How many uploaded files it has; null when it has none of them. */
  filesInBackup: z.number().int().nullable(),
  here: restoreCounts,
  /** Whether what is here now is backed up first: not on an empty install. */
  makesSafetyBackup: z.boolean(),
});
export type RestoreOverview = z.infer<typeof restoreOverview>;

export const restoreStateResponse = z.object({
  id: idInput,
  phase: z.enum(restorePhases),
  fileName: z.string(),
  sizeBytes: z.number().int(),
  receivedBytes: z.number().int(),
  overview: restoreOverview.nullable(),
  refusal: z.enum(restoreRefusalCodes).nullable(),
  stage: z.enum(restoreStages).nullable(),
  /** The stages this restore goes through, in order. */
  stages: z.array(z.enum(restoreStages)),
  /** Of the check or of the stage going, 0 to 100; null when it cannot be told. */
  percent: z.number().int().min(0).max(100).nullable(),
  failure: z.enum(restoreFailureCodes).nullable(),
  /** The file made of what was here before, kept in Backups neste servidor. */
  safetyBackupFileName: z.string().nullable(),
});
export type RestoreStateResponse = z.infer<typeof restoreStateResponse>;

/** `state` is null when no restore was begun. */
export const currentRestoreResponse = z.object({ state: restoreStateResponse.nullable() });
export type CurrentRestoreResponse = z.infer<typeof currentRestoreResponse>;

export const startRestoreUploadBody = z.strictObject({
  // No control characters: the name goes into the history once the data is already replaced.
  fileName: z
    .string()
    .min(1)
    .max(255)
    .regex(/^\P{Cc}+$/u),
  sizeBytes: z.number().int().positive(),
});
export type StartRestoreUploadBody = z.infer<typeof startRestoreUploadBody>;

/** A part's one-time key, 16 bytes in base64: it opens that part of that file and nothing else. */
export const checkRestoreBody = z.strictObject({
  /** The key the person chose: what is here now is backed up with it before it is replaced. */
  publicKey: z.string().regex(AGE_PUBLIC_KEY_PATTERN),
  fileKeys: z
    .array(
      z.strictObject({
        part: z.enum(backupPartNames),
        fileKey: z.string().regex(/^[A-Za-z0-9+/]{22}==$/),
      }),
    )
    .min(1)
    .max(backupPartNames.length),
});
export type CheckRestoreBody = z.infer<typeof checkRestoreBody>;

export const startRestoreBody = z
  .strictObject({
    includesDatabase: z.boolean(),
    includesFiles: z.boolean(),
    confirmation: z.literal(RESTORE_CONFIRMATION),
  })
  .refine((body) => body.includesDatabase || body.includesFiles, {
    message: 'Nothing chosen to restore',
    path: ['includesDatabase'],
  });
export type StartRestoreBody = z.infer<typeof startRestoreBody>;

/** Follows the restore while the app is closed, when nobody's login can be checked. */
export const startedRestoreResponse = z.object({ token: z.string() });
export type StartedRestoreResponse = z.infer<typeof startedRestoreResponse>;

export const RESTORE_TOKEN_HEADER = 'x-restore-token';
