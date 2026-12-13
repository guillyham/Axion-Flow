// Copies a backup to an SFTP server (backups design, "Destinations"), through ssh2: a NAS on the
// office network, or any host with OpenSSH. Logs in with a password or a pasted private key.
//
// The server's key is pinned. Testar conexão answers its fingerprint, which saving stores; a copy
// connects only to a server showing that key, and refuses before logging in otherwise, so the
// password or key never reaches a server pretending to be the saved one. The fingerprint is the
// SHA-256 of the key, as `ssh-keygen -l` prints it (`SHA256:…`), so it can be compared by eye.
//
// A copy is written as `<fileName>.<ulid>.partial`, a name of its own for every attempt, and
// renamed when complete, so a cut connection leaves a file that does not look like a backup, and
// two uploads of the same name (two installations sharing a folder) never write into one file.
// A failed attempt removes its own partial file when the connection still allows it; the app
// removes nothing else at a destination but the connection test's file.
//
// A file already under the name is never replaced (ruling R25). The rename is SFTP's own RENAME,
// which OpenSSH refuses when the target exists, never posix-rename@openssh.com, which replaces
// it. A file there of the backup's size is this backup, copied by an earlier attempt; any other
// file there is refused as `write_refused`.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { newId } from '@rr/shared';
import ssh2, { type ConnectConfig, type SFTPWrapper } from 'ssh2';
import type { PinnedAddress } from '../net/public-address.js';
import { isAbortError } from './backup-error.js';
import { resolveDestinationHost } from './destination-address.js';
import {
  BackupDestinationError,
  backupFileSizeOf,
  CONNECTION_TEST_CONTENT,
  connectionTestFileName,
  refuseUnsafeFileName,
  unreachableCodeOf,
  withinDeadline,
  type DestinationNetwork,
} from './destination-common.js';
import type { BackupDestinationClient, SftpDestinationSettings } from './destinations.js';

const { Client, utils } = ssh2;
const STATUS = utils.sftp.STATUS_CODE;

/** Up to the end of the SSH handshake and login. */
const CONNECT_TIMEOUT_MS = 20_000;
/** A server that misses four keepalives in a row (a minute) is gone. */
const KEEPALIVE_INTERVAL_MS = 15_000;
const KEEPALIVE_COUNT_MAX = 4;

/** `SHA256:` and the unpadded base64 of the SHA-256 of the key, as `ssh-keygen -l` prints it. */
export function hostKeyFingerprint(key: Buffer): string {
  const digest = createHash('sha256').update(key).digest('base64');
  return `SHA256:${digest.replace(/=+$/, '')}`;
}

/** Where a file goes: inside the folder, or the login's own folder when there is none. */
export function sftpRemotePath(folder: string | null, fileName: string): string {
  if (folder === null) return fileName;
  return posix.join(folder, fileName);
}

type SftpSession = { sftp: SFTPWrapper; hostKeySha256: string };

type LoginSecret = Pick<ConnectConfig, 'password' | 'privateKey' | 'tryKeyboard'>;

/** The login part of the connection settings; refuses a secret that cannot work before connecting. */
function loginSecretOf(settings: SftpDestinationSettings, secret: string | null): LoginSecret {
  if (settings.sftpAuthentication === 'password') {
    if (secret === null) {
      throw new BackupDestinationError(
        'authentication_failed',
        'No password is saved for this SFTP destination',
      );
    }
    // Some servers take a password only through keyboard-interactive; the answer is the same.
    return { password: secret, tryKeyboard: true };
  }
  if (secret === null || utils.parseKey(secret) instanceof Error) {
    throw new BackupDestinationError(
      'authentication_failed',
      'The private key cannot be read (a key protected by a passphrase is not supported)',
    );
  }
  return { privateKey: secret };
}

/** What a failed connection or login means, as a code the tab shows. */
function connectionFailure(
  error: unknown,
  hostKey: { seen: string | null; refused: boolean },
): unknown {
  const options = { cause: error };
  if (hostKey.refused) {
    return new BackupDestinationError(
      'host_key_changed',
      "The SFTP server's key is not the pinned one: the server's key changed",
      { ...options, ...(hostKey.seen === null ? {} : { hostKeySha256: hostKey.seen }) },
    );
  }
  const level = (error as { level?: unknown } | null)?.level;
  if (level === 'client-authentication') {
    return new BackupDestinationError(
      'authentication_failed',
      'The SFTP server refused the username, password or key',
      options,
    );
  }
  if (level === 'client-timeout') {
    return new BackupDestinationError(
      'timeout',
      'The SFTP server took too long to answer',
      options,
    );
  }
  const unreachable = unreachableCodeOf(error);
  if (unreachable !== null) {
    return new BackupDestinationError(
      'not_reachable',
      `The SFTP server cannot be reached (${unreachable})`,
      options,
    );
  }
  return new BackupDestinationError(
    'not_reachable',
    'The SSH connection to the SFTP server failed',
    options,
  );
}

/**
 * Connects to `pinned`, checks the server's key against `expectedHostKey` (any key when null)
 * and logs in. `lost` rejects when the connection closes, which the caller races its requests
 * against: ssh2 leaves a request sent after the server hung up without an answer (fastPut's
 * closing of its file does that), so on its own a cut copy would wait for its deadline.
 * The connection closes when `signal` fires, or on `close()`.
 */
function openSession(
  settings: SftpDestinationSettings,
  login: LoginSecret,
  pinned: PinnedAddress,
  expectedHostKey: string | null,
  signal: AbortSignal,
): { session: Promise<SftpSession>; lost: Promise<never>; close(): void } {
  const client = new Client();
  const hostKey = { seen: null as string | null, refused: false };
  const end = () => client.end();
  signal.addEventListener('abort', end, { once: true });

  let markLost: (error: unknown) => void = () => undefined;
  const lost = new Promise<never>((_resolve, reject) => {
    markLost = reject;
  });
  // A connection closed after the work finished is no failure.
  lost.catch(() => undefined);

  const session = new Promise<SftpSession>((resolve, reject) => {
    client.on('error', (error) => reject(connectionFailure(error, hostKey)));
    client.on('close', () => {
      const error = new BackupDestinationError(
        'not_reachable',
        'The connection to the SFTP server was lost',
      );
      reject(error);
      markLost(error);
    });
    client.on('keyboard-interactive', (_name, _instructions, _language, prompts, finish) => {
      finish(prompts.map(() => login.password ?? ''));
    });
    client.on('ready', () => {
      client.sftp((error, sftp) => {
        if (error) {
          reject(
            new BackupDestinationError('write_refused', 'The server does not offer SFTP', {
              cause: error,
            }),
          );
          return;
        }
        resolve({ sftp, hostKeySha256: hostKey.seen! });
      });
    });
    client.connect({
      host: pinned.address,
      port: settings.sftpPort,
      username: settings.sftpUsername,
      ...login,
      // Runs before any login: a refused key means the secret is never sent.
      hostVerifier: (key: Buffer) => {
        hostKey.seen = hostKeyFingerprint(key);
        hostKey.refused = expectedHostKey !== null && hostKey.seen !== expectedHostKey;
        return !hostKey.refused;
      },
      readyTimeout: CONNECT_TIMEOUT_MS,
      keepaliveInterval: KEEPALIVE_INTERVAL_MS,
      keepaliveCountMax: KEEPALIVE_COUNT_MAX,
    });
  });
  return {
    session,
    lost,
    close() {
      signal.removeEventListener('abort', end);
      end();
    },
  };
}

/** What a failed SFTP request means: the server's status when it answered one. */
function requestFailure(error: unknown, action: string): unknown {
  if (error instanceof BackupDestinationError || isAbortError(error)) return error;
  const status = (error as { code?: unknown } | null)?.code;
  const options = { cause: error };
  if (status === STATUS.NO_SUCH_FILE) {
    return new BackupDestinationError(
      'write_refused',
      `The SFTP server could not ${action}: the folder does not exist`,
      options,
    );
  }
  if (status === STATUS.PERMISSION_DENIED) {
    return new BackupDestinationError(
      'write_refused',
      `The SFTP server does not allow this login to ${action}`,
      options,
    );
  }
  if (typeof status === 'number') {
    return new BackupDestinationError(
      'write_refused',
      `The SFTP server could not ${action} (status ${status})`,
      options,
    );
  }
  return new BackupDestinationError(
    'not_reachable',
    `The connection to the SFTP server was lost while trying to ${action}`,
    options,
  );
}

function sftpRequest(action: string, send: (callback: (error?: Error | null) => void) => void) {
  return new Promise<void>((resolve, reject) => {
    send((error) => (error ? reject(requestFailure(error, action)) : resolve()));
  });
}

/** The size of the file at `path` on the server; null when there is none (or no answer). */
function remoteSizeOf(sftp: SFTPWrapper, path: string): Promise<number | null> {
  return new Promise((resolve) => {
    sftp.stat(path, (error, attributes) => resolve(error ? null : (attributes.size ?? null)));
  });
}

function nameTakenFailure(remotePath: string): BackupDestinationError {
  const name = posix.basename(remotePath);
  return new BackupDestinationError(
    'write_refused',
    `The SFTP server already has another file named ${name}; it is never replaced`,
  );
}

/** Removes this attempt's own partial file; a failure to do so changes nothing. */
async function removeOwnPartial(sftp: SFTPWrapper, partialPath: string): Promise<void> {
  await sftpRequest('remove the partial copy', (callback) =>
    sftp.unlink(partialPath, callback),
  ).catch(() => undefined);
}

/**
 * SFTP's own RENAME, never posix-rename: OpenSSH refuses it when the target exists, so it cannot
 * replace a file. A refused rename with the whole backup already under the name is a retry of an
 * attempt whose rename went through but whose answer was lost: that copy is done.
 */
async function renameInto(
  sftp: SFTPWrapper,
  move: { from: string; to: string },
  sizeBytes: number,
): Promise<void> {
  try {
    await sftpRequest('rename the copied backup', (callback) =>
      sftp.rename(move.from, move.to, callback),
    );
  } catch (error) {
    const sizeThere = await remoteSizeOf(sftp, move.to);
    if (sizeThere === sizeBytes) {
      await removeOwnPartial(sftp, move.from);
      return;
    }
    if (sizeThere !== null) throw nameTakenFailure(move.to);
    throw error;
  }
}

async function copyFile(sftp: SFTPWrapper, filePath: string, remotePath: string): Promise<void> {
  // Read here first, so a missing local file is not taken for a lost connection.
  const sizeBytes = await backupFileSizeOf(filePath);
  const sizeThere = await remoteSizeOf(sftp, remotePath);
  // An earlier attempt whose rename went through but whose answer was lost: nothing to send.
  if (sizeThere === sizeBytes) return;
  if (sizeThere !== null) throw nameTakenFailure(remotePath);
  const partialPath = `${remotePath}.${newId()}.partial`;
  try {
    await sftpRequest('write the backup', (callback) =>
      sftp.fastPut(filePath, partialPath, { mode: 0o600 }, callback),
    );
    await renameInto(sftp, { from: partialPath, to: remotePath }, sizeBytes);
  } catch (error) {
    await removeOwnPartial(sftp, partialPath);
    throw error;
  }
}

async function writeAndRemoveTestFile(sftp: SFTPWrapper, folder: string | null): Promise<void> {
  const path = sftpRemotePath(folder, connectionTestFileName());
  // `wx` opens with EXCL: like a backup, the test file never replaces a file already there.
  await sftpRequest('write a test file', (callback) =>
    sftp.writeFile(path, CONNECTION_TEST_CONTENT, { flag: 'wx' }, callback),
  );
  await sftpRequest('remove the test file', (callback) => sftp.unlink(path, callback));
}

export function sftpDestinationClient(
  settings: SftpDestinationSettings,
  secret: string | null,
  network: DestinationNetwork,
): BackupDestinationClient {
  /** Resolves and pins the host, logs in, runs `work`, and always closes the connection. */
  async function withSession<T>(
    signal: AbortSignal,
    expectedHostKey: string | null,
    work: (session: SftpSession) => Promise<T>,
  ): Promise<T> {
    const login = loginSecretOf(settings, secret);
    const pinned = await resolveDestinationHost(settings.sftpHost, network);
    signal.throwIfAborted();
    const connection = openSession(settings, login, pinned, expectedHostKey, signal);
    try {
      const session = await connection.session;
      return await Promise.race([work(session), connection.lost]);
    } finally {
      connection.close();
    }
  }

  return {
    async upload(filePath, fileName, signal) {
      refuseUnsafeFileName(fileName);
      const pinnedHostKey = settings.sftpHostKeySha256 ?? null;
      if (pinnedHostKey === null) {
        throw new BackupDestinationError(
          'host_key_changed',
          'No server key is pinned for this SFTP destination: test the connection and save',
        );
      }
      await withinDeadline(signal, network.deadlines.uploadMs, (operationSignal) =>
        withSession(operationSignal, pinnedHostKey, ({ sftp }) =>
          copyFile(sftp, filePath, sftpRemotePath(settings.sftpFolder, fileName)),
        ),
      );
    },
    test(signal) {
      // A key typed or saved in the form is checked here too, before the secret is sent; the
      // error answers the key the server shows now, for the screen to offer.
      return withinDeadline(signal, network.deadlines.testMs, (operationSignal) =>
        withSession(operationSignal, settings.sftpHostKeySha256 ?? null, async (session) => {
          await writeAndRemoveTestFile(session.sftp, settings.sftpFolder);
          return { hostKeySha256: session.hostKeySha256 };
        }),
      );
    },
  };
}
