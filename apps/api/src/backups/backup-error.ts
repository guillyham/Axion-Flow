// Why writing a backup failed, as one of the codes the Backup tab shows (backupErrorCodes), with
// a short English message for the run's row and the logs. Messages never hold the database URL,
// a password or a raw error from another server.
import type { BackupErrorCode } from '@rr/shared';

export class BackupError extends Error {
  readonly code: BackupErrorCode;

  constructor(code: BackupErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'BackupError';
    this.code = code;
  }
}

/** Whether the error is the one an AbortSignal gives: the run was stopped, not broken. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/**
 * The error as a BackupError: one that already has a code (or is an abort) is kept as it is,
 * anything else gets `code` and `message`, the original kept as the cause for debugging.
 */
export function asBackupError(error: unknown, code: BackupErrorCode, message: string): Error {
  if (error instanceof BackupError || isAbortError(error)) return error as Error;
  return new BackupError(code, message, { cause: error });
}
