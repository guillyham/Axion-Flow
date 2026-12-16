// Made-up backups for the tests of Configurações › Backup: an overview as the API answers it, with
// an S3 destination switched on and an SFTP one switched off, and backups to list. Test data only:
// the keys are the pattern of an age public key, no private key exists for them.
import type {
  BackupDestinationResponse,
  BackupOverview,
  BackupRunResponse,
  BackupSettingsResponse,
} from '@rr/shared';

export const KEY_A = `age1${'qpzry9x8gf'.repeat(5)}qpzry9x8`;
export const KEY_B = `age1${'2tvdw0s3jn'.repeat(5)}2tvdw0s3`;
export const FINGERPRINT_A = `SHA256:${'A'.repeat(43)}`;
export const FINGERPRINT_B = `SHA256:${'B'.repeat(43)}`;

export const savedSettings: BackupSettingsResponse = {
  isSaved: true,
  isEnabled: true,
  scheduleWeekDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
  scheduleTimeOfDay: '02:30',
  keepBackupCount: 14,
  includesDatabase: true,
  includesFiles: true,
  publicKey: KEY_A,
  updatedAt: '2026-12-13T12:00:00.000Z',
};

/** A new install's: nothing saved, the defaults, no key. */
export const unsavedSettings: BackupSettingsResponse = {
  ...savedSettings,
  isSaved: false,
  isEnabled: false,
  publicKey: null,
  updatedAt: null,
};

export const s3Destination: Extract<BackupDestinationResponse, { kind: 's3' }> = {
  kind: 's3',
  id: '01S3DESTINATION',
  name: 'S3',
  isEnabled: true,
  hasSecret: true,
  updatedAt: '2026-12-13T12:00:00.000Z',
  s3Endpoint: 'https://s3.example.test',
  s3Region: 'us-east-1',
  s3Bucket: 'backups',
  s3Prefix: null,
  s3AccessKeyId: 'AKIAEXAMPLE',
};

export const sftpDestination: Extract<BackupDestinationResponse, { kind: 'sftp' }> = {
  kind: 'sftp',
  id: '01SFTPDESTINATION',
  name: 'SFTP',
  isEnabled: false,
  hasSecret: true,
  updatedAt: '2026-12-13T12:00:00.000Z',
  sftpHost: 'nas.example.test',
  sftpPort: 22,
  sftpUsername: 'backup',
  sftpFolder: null,
  sftpAuthentication: 'password',
  sftpHostKeySha256: FINGERPRINT_A,
};

export function aRun(change: Partial<BackupRunResponse> = {}): BackupRunResponse {
  return {
    id: '01RUN',
    trigger: 'schedule',
    status: 'succeeded',
    requestedById: null,
    createdAt: '2026-12-13T05:30:00.000Z',
    startedAt: '2026-12-13T05:30:00.000Z',
    finishedAt: '2026-12-13T05:31:00.000Z',
    includesDatabase: true,
    includesFiles: true,
    publicKey: KEY_A,
    fileName: 'axion-flow-backup-2026-12-13-0230.tar',
    sizeBytes: 412 * 1024 * 1024,
    sha256: 'ab'.repeat(32),
    errorCode: null,
    errorMessage: null,
    copies: [{ destinationId: s3Destination.id, status: 'succeeded', errorCode: null }],
    ...change,
  };
}

export function anOverview(change: Partial<BackupOverview> = {}): BackupOverview {
  const run = aRun();
  return {
    isRestoredCopy: false,
    settings: savedSettings,
    destinations: [s3Destination, sftpDestination],
    runs: [run],
    lastRun: run,
    progress: null,
    serverSpace: { usedBytes: run.sizeBytes ?? 0, freeBytes: 20 * 1024 * 1024 * 1024 },
    canRestore: true,
    ...change,
  };
}
