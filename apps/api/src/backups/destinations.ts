// The places a copy of each backup goes besides this server (backups design, "Destinations"): an
// S3-compatible bucket or an SFTP server. The worker uploads each finished file through
// `destinationClientFor` (the saved row); Testar conexão goes through `clientForSettings`, since
// it tests the form as typed, before anything is saved.
//
// Every client resolves and pins its host with the destination address rule
// (destination-address.ts) on each operation, and runs it under a deadline. Failures reject with
// a `BackupDestinationError` (a `BackupError`) whose code the tab shows; the caller stopping
// rejects with its AbortError.
import type { BackupSftpAuthentication, Config } from '@rr/shared';
import type { BackupDestinationRow } from '../commands/backup-overview.js';
import type { HostLookup } from '../net/public-address.js';
import { decryptSecret, secretContext, SecretUnreadableError } from '../secrets.js';
import {
  BackupDestinationError,
  DEFAULT_DESTINATION_DEADLINES,
  type DestinationDeadlines,
  type DestinationNetwork,
} from './destination-common.js';
import { s3DestinationClient } from './s3-destination.js';
import { sftpDestinationClient } from './sftp-destination.js';

export { BackupDestinationError } from './destination-common.js';

export interface BackupDestinationClient {
  /**
   * Copies the file at `filePath` to the destination as `fileName`. It only ever appears there
   * under that name complete: an SFTP copy is written as `<fileName>.partial` and renamed, an S3
   * object exists only once its upload completed.
   */
  upload(filePath: string, fileName: string, signal: AbortSignal): Promise<void>;
  /**
   * Testar conexão: writes and removes a small test file. An SFTP server answers its key's
   * fingerprint (`SHA256:…`), which saving pins.
   */
  test(signal: AbortSignal): Promise<DestinationTestResult>;
}

/**
 * What Testar conexão found. `hostKeySha256`: the SFTP server's key, to pin. `testFileLeft`: the
 * test file was written but could not be removed (an S3 key that may only write, as the docs
 * advise); the destination works, and the screen can say the file stayed.
 */
export type DestinationTestResult = { hostKeySha256?: string; testFileLeft?: boolean };

export type S3DestinationSettings = {
  kind: 's3';
  s3Endpoint: string;
  s3Region: string;
  s3Bucket: string;
  /** The folder inside the bucket; null: the bucket's top. */
  s3Prefix: string | null;
  s3AccessKeyId: string;
};

export type SftpDestinationSettings = {
  kind: 'sftp';
  sftpHost: string;
  sftpPort: number;
  sftpUsername: string;
  /** Null: the login's own folder. */
  sftpFolder: string | null;
  sftpAuthentication: BackupSftpAuthentication;
  /** The pinned server key; a copy needs one, Testar conexão works without. */
  sftpHostKeySha256?: string | null;
};

/** A destination's settings, saved or as typed in the form (the save body fits as it is). */
export type DestinationClientSettings = S3DestinationSettings | SftpDestinationSettings;

export type BackupDestinationDeps = {
  config: Pick<Config, 'secretsKey' | 'previousSecretsKeys' | 'backupsAllowLocal'>;
  /** Tests only: answers DNS instead of the system resolver. */
  lookup?: HostLookup;
  /** Tests only: shorter deadlines than the defaults. */
  deadlines?: Partial<DestinationDeadlines>;
};

function networkOf(deps: BackupDestinationDeps): DestinationNetwork {
  return {
    allowLocal: deps.config.backupsAllowLocal,
    ...(deps.lookup ? { lookup: deps.lookup } : {}),
    deadlines: { ...DEFAULT_DESTINATION_DEADLINES, ...deps.deadlines },
  };
}

/**
 * A client for `settings` with the secret in the clear (the S3 secret access key, or the SFTP
 * password or private key); null when none is saved.
 */
export function clientForSettings(
  settings: DestinationClientSettings,
  plainSecret: string | null,
  deps: BackupDestinationDeps,
): BackupDestinationClient {
  const network = networkOf(deps);
  if (settings.kind === 's3') return s3DestinationClient(settings, plainSecret, network);
  return sftpDestinationClient(settings, plainSecret, network);
}

/** A saved row's settings: the table's kind check makes sure the kind's columns are set. */
function settingsOfRow(row: BackupDestinationRow): DestinationClientSettings {
  if (row.kind === 's3') {
    return {
      kind: 's3',
      s3Endpoint: row.s3Endpoint!,
      s3Region: row.s3Region!,
      s3Bucket: row.s3Bucket!,
      s3Prefix: row.s3Prefix,
      s3AccessKeyId: row.s3AccessKeyId!,
    };
  }
  return {
    kind: 'sftp',
    sftpHost: row.sftpHost!,
    sftpPort: row.sftpPort!,
    sftpUsername: row.sftpUsername!,
    sftpFolder: row.sftpFolder,
    sftpAuthentication: row.sftpAuthentication!,
    sftpHostKeySha256: row.sftpHostKeySha256,
  };
}

/** The saved secret in the clear, bound to the row's id (secrets.ts). */
function plainSecretOf(
  row: BackupDestinationRow,
  config: BackupDestinationDeps['config'],
): string | null {
  if (row.secretEncrypted === null) return null;
  if (config.secretsKey === null) throw new SecretUnreadableError('RR_SECRETS_KEY is not set');
  return decryptSecret(
    row.secretEncrypted,
    config.secretsKey,
    secretContext.backupDestinationSecret(row.id),
    config.previousSecretsKeys,
  );
}

/** A client whose every operation fails with `error`, so the copy records it like any other. */
function failingClient(error: BackupDestinationError): BackupDestinationClient {
  return {
    upload: () => Promise.reject(error),
    test: () => Promise.reject(error),
  };
}

/** The client for a saved destination; a secret this server cannot open fails its operations. */
export function destinationClientFor(
  row: BackupDestinationRow,
  deps: BackupDestinationDeps,
): BackupDestinationClient {
  let plainSecret: string | null;
  try {
    plainSecret = plainSecretOf(row, deps.config);
  } catch (error) {
    if (!(error instanceof SecretUnreadableError)) throw error;
    return failingClient(
      new BackupDestinationError(
        'secret_unreadable',
        "The destination's saved secret cannot be decrypted with this server's key",
      ),
    );
  }
  return clientForSettings(settingsOfRow(row), plainSecret, deps);
}
