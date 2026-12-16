// The app closed while a backup is restored (restore design, "Closing the app"). The restore
// program says so in a file of the backups folder (restore-state.ts), because the database is what
// is being replaced; the api and the worker look at it every second.
//
// The api then answers `restoring` (503) to everything but its health and the restore's own state,
// which it gives to whoever has the token of the one restoring: no login can be checked meanwhile.
// After a restore that replaced the database the process starts anew (`onReplaced`): what it
// remembers, and the live feed's place in the history, are of a database that is gone.
import { setTimeout as delay } from 'node:timers/promises';
import { AppError, RESTORE_TOKEN_HEADER } from '@rr/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isAppClosed, readStoredRestore } from './restore-state.js';

const LOOK_EVERY_MS = 1000;

/** What a process exits with to be started again: by Docker, whatever the code, or by `pnpm dev`. */
export const START_ME_AGAIN = 75;

export class ClosedApp {
  isClosed = false;
  #timer: NodeJS.Timeout | null = null;
  private readonly backupsDir: string;
  private readonly onReplaced: () => void;
  private readonly onClosed: () => void;

  constructor(options: { backupsDir: string; onClosed?: () => void; onReplaced?: () => void }) {
    this.backupsDir = options.backupsDir;
    this.onClosed = options.onClosed ?? (() => {});
    this.onReplaced = options.onReplaced ?? (() => {});
  }

  /** Looks every second until `stop`. */
  start(): void {
    this.#timer = setInterval(() => void this.look(), LOOK_EVERY_MS);
    this.#timer.unref();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async look(): Promise<void> {
    const stored = await readStoredRestore(this.backupsDir).catch(() => null);
    const isClosed = stored?.isClosed === true;
    if (isClosed === this.isClosed) return;
    const isReplaced =
      !isClosed && stored?.state.phase === 'succeeded' && stored.run?.includesDatabase === true;
    if (isReplaced) {
      // Still closed until the new process answers: this one knows only the old database.
      this.stop();
      this.onReplaced();
      return;
    }
    this.isClosed = isClosed;
    if (isClosed) this.onClosed();
  }
}

/** Waits for a restore going on to end: what starts now would work on half a database. */
export async function untilAppOpens(
  backupsDir: string,
  onWait: () => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!(await isAppClosed(backupsDir))) return;
  onWait();
  while (!signal?.aborted && (await isAppClosed(backupsDir)))
    await delay(LOOK_EVERY_MS, undefined, signal ? { signal } : {}).catch(() => undefined);
}

/**
 * Refuses everything while the app is closed. Registered before the login is looked at, since
 * that asks the database. `answerState`: gives the restore's state to whoever has its token.
 */
export function refuseWhileClosed(
  app: FastifyInstance,
  options: {
    isClosed: () => boolean;
    statePath: string;
    /** Answered as always: what tells Docker the process is alive. */
    healthPath: string;
    answerState: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
  },
): void {
  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0];
    // Also once the app is open again: whoever restored is signed out, and wants to know the end.
    const isAskingState = request.method === 'GET' && path === options.statePath;
    if (isAskingState && request.headers[RESTORE_TOKEN_HEADER] !== undefined) {
      await options.answerState(request, reply);
      return reply;
    }
    if (!options.isClosed() || path === options.healthPath) return;
    reply.header('Retry-After', '5');
    throw new AppError('restoring', 503);
  });
}
