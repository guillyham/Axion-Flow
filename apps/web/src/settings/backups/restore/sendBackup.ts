// Sends the backup file to the server a piece at a time, so a connection that drops costs one
// piece: it waits and goes on from where the server says the file stands.
import { RESTORE_PIECE_BYTES, type RestoreStateResponse } from '@rr/shared';
import { api, ApiError } from '../../../api.js';

/** Tries of one piece before giving up, some four minutes in all. */
const TRIES = 10;
const LONGEST_WAIT_MS = 30_000;

const waitBefore = (tries: number) => Math.min(LONGEST_WAIT_MS, 1000 * 2 ** (tries - 1));

/** Resolves after `ms`, or as soon as `signal` stops it. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      done();
    });
  });
}

/** Where the server says the file stands, when that is why it refused a piece. */
function standsAt(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.code !== 'restore_piece_misplaced') return null;
  const { receivedBytes } = (error.details ?? {}) as { receivedBytes?: unknown };
  return typeof receivedBytes === 'number' ? receivedBytes : null;
}

/** No answer, or the server's own trouble. */
export const isWorthTryingAgain = (error: unknown) =>
  error instanceof ApiError && (error.status === 0 || error.status >= 500);

export async function sendBackup(options: {
  file: File;
  state: RestoreStateResponse;
  onSent: (bytes: number) => void;
  signal: AbortSignal;
  /** Tests do not wait. */
  wait?: typeof pause;
}): Promise<void> {
  const { file, state, onSent, signal } = options;
  const wait = options.wait ?? pause;
  let sent = state.receivedBytes;
  let tries = 0;
  while (sent < file.size) {
    onSent(sent);
    const piece = file.slice(sent, sent + RESTORE_PIECE_BYTES);
    try {
      sent = (await api.sendRestorePiece(state.id, sent, piece, signal)).receivedBytes;
      tries = 0;
    } catch (error) {
      signal.throwIfAborted();
      tries += 1;
      const standing = standsAt(error);
      if (tries >= TRIES || (standing === null && !isWorthTryingAgain(error))) throw error;
      if (standing !== null) sent = standing;
      await wait(waitBefore(tries), signal);
      signal.throwIfAborted();
    }
  }
  onSent(sent);
}
