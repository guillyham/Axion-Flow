// What the S3 and SFTP destinations share (backups design, "Destinations"): the error a failed
// copy or Testar conexão ends with, the deadline every operation runs under, the network settings
// they are built with, and the checks on the names they write.
//
// Errors carry a code of the shared `backupErrorCodes` list, which the tab turns into pt-BR text,
// and a short English message for the copy's row and the logs. A message never holds the secret,
// an address with a login in it, or a raw error from the other server: at most a status number,
// an S3 error name or an errno code, each checked against a narrow pattern first.
import { stat } from 'node:fs/promises';
import type { BackupErrorCode } from '@rr/shared';
import { newId } from '@rr/shared';
import type { HostLookup } from '../net/public-address.js';
import { BackupError } from './backup-error.js';

export class BackupDestinationError extends BackupError {
  /** On `host_key_changed` from Testar conexão: the key the server shows now, for the screen. */
  readonly hostKeySha256: string | undefined;

  constructor(
    code: BackupErrorCode,
    message: string,
    options: { cause?: unknown; hostKeySha256?: string } = {},
  ) {
    super(code, message, { cause: options.cause });
    this.name = 'BackupDestinationError';
    this.hostKeySha256 = options.hostKeySha256;
  }
}

/** How long one operation may take in all, connecting included. */
export type DestinationDeadlines = { testMs: number; uploadMs: number };

/**
 * Testar conexão waits as long as a person would. A copy may move many gigabytes over an office
 * line; past six hours something is stuck, and the worker's retry starts it again.
 */
export const DEFAULT_DESTINATION_DEADLINES: DestinationDeadlines = {
  testMs: 30_000,
  uploadMs: 6 * 60 * 60 * 1000,
};

/** What a destination client needs besides its settings and secret. */
export type DestinationNetwork = {
  /** RR_BACKUPS_ALLOW_LOCAL: loopback destinations, for tests and a local check only. */
  allowLocal: boolean;
  /** Tests only: answers DNS instead of the system resolver. */
  lookup?: HostLookup;
  deadlines: DestinationDeadlines;
};

/**
 * Runs `work` with a signal that fires when the caller stops or `deadlineMs` passes. The caller's
 * stop rejects with its own reason (an AbortError: the run was stopped, nothing broke); the
 * deadline rejects with `timeout`. `work` should give up on the signal; if it does not, the
 * answer still comes on time and `work` is left to finish on its own.
 */
export async function withinDeadline<T>(
  callerSignal: AbortSignal,
  deadlineMs: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  callerSignal.throwIfAborted();
  const deadline = AbortSignal.timeout(deadlineMs);
  const signal = AbortSignal.any([callerSignal, deadline]);
  const stopped = new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(stopError(callerSignal)), { once: true });
  });
  // Keeps a stop that comes after `work` settled from being an unhandled rejection.
  stopped.catch(() => undefined);
  try {
    return await Promise.race([work(signal), stopped]);
  } catch (error) {
    if (signal.aborted) throw stopError(callerSignal);
    throw error;
  }
}

function stopError(callerSignal: AbortSignal): unknown {
  if (callerSignal.aborted) return callerSignal.reason;
  return new BackupDestinationError('timeout', 'The destination took too long to answer');
}

/**
 * A backup's file name as the destination will store it: a plain name, never a path, so a copy
 * cannot land outside the configured folder or prefix.
 */
export function refuseUnsafeFileName(fileName: string): void {
  const plain = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(fileName) && !fileName.includes('..');
  if (!plain) throw new Error('A backup file name must be a plain name, not a path');
}

/** The size of the backup file to copy; `unexpected` when this server cannot read it. */
export async function backupFileSizeOf(filePath: string): Promise<number> {
  try {
    return (await stat(filePath)).size;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'error';
    throw new BackupDestinationError('unexpected', `The backup file cannot be read (${code})`, {
      cause: error,
    });
  }
}

/** The file Testar conexão writes and removes: `axion-flow-test-<ulid>.txt`. */
export function connectionTestFileName(): string {
  return `axion-flow-test-${newId()}.txt`;
}

export const CONNECTION_TEST_CONTENT = 'Axion Flow backup connection test. Safe to delete.\n';

/** The network failures that mean the other side cannot be reached, by errno code. */
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'ENETUNREACH',
  'ENETDOWN',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ETIMEDOUT',
]);

/** The error's errno code when it is one of the unreachable ones, else null. */
export function unreachableCodeOf(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && UNREACHABLE_CODES.has(code) ? code : null;
}
