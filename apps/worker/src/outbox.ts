// The outbox dispatcher: hands every row of `events` to the handlers, in `seq` order, and then
// sets its `dispatched_at`. That column is the only thing the worker ever writes to `events`.
//
// What handlers can rely on:
// - At least once. An event is marked only after every handler returned. If a handler throws, or
//   the worker dies before the mark, the event is handed over again, to every handler, from the
//   first one. Handlers must tolerate seeing an event twice (`event.id` identifies it).
// - Never skipped. A failing event blocks the ones behind it until it succeeds; the dispatcher
//   retries it with a growing pause (1 s, doubling to 30 s) for as long as it takes.
// - In `seq` order, one event at a time, live work first: events the Runrun.it importer wrote
//   wait while there are others, so a comment or an urgent task is not stuck behind thousands of
//   imported ones (owner's report, 2026-12-08). Imported rows make no notifications, and the
//   handlers that see them (search, webhooks) read the current data. `seq` is insert order: a
//   transaction that commits late can show up with a lower `seq` than events already dispatched;
//   it is picked up on the next read. The events of one entity arrive in order (the command bus
//   locks the entity), except that a live event can come before the import's events of the same
//   entity still waiting.
// - One dispatcher per database. A PostgreSQL advisory lock picks it; other workers idle and ask again
//   every 5 s. The lock lives on one connection: when a worker dies, PostgreSQL frees it.
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { errorLogSerializer } from '@rr/api/src/http/log.js';
import { events, connectionDb, type Db, type Tx } from '@rr/db';
import type { StoredEvent } from '@rr/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

/** Rules and webhooks plug in here later. `name` is for logs. */
export type EventHandler = {
  name: string;
  /** Throw to have the event retried. May see the same event more than once. */
  handle(event: StoredEvent): Promise<void>;
};

export type DispatcherLogger = {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
};

export type DispatcherOptions = {
  db: Db;
  /** Run in this order for each event. */
  handlers: EventHandler[];
  /** Events read per query. Default 100. */
  batchSize?: number;
  /** Pause when there is nothing left to dispatch. Default 250. */
  pollMs?: number;
  /** Abort to stop: the event in flight finishes, the lock is released, the promise resolves. */
  signal: AbortSignal;
  /** Pause before asking for the lock again (held by another worker, or database down). Default 5000. */
  lockRetryMs?: number;
  /** Pause after a failed event: `initialMs`, doubling up to `maxMs`. Default 1000 and 30000. */
  backoff?: { initialMs?: number; maxMs?: number };
  /** The clock behind `dispatched_at`. Default `() => new Date()`. */
  now?: () => Date;
  /** Waits `ms` or until `signal` aborts, whichever comes first; never rejects. For tests. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Default: one JSON line per entry on stdout / stderr. */
  logger?: DispatcherLogger;
};

const LOCK_PREFIX = 'rr_outbox:';

/** The importer's `actor_type` (importerActor in apps/api): its events go after live ones. */
const IMPORTER_ACTOR_TYPE = 'importer';

/** False for live events, true for the importer's, so ordering by it puts live work first. */
const isImportEvent = sql`(${events.actorType} = ${IMPORTER_ACTOR_TYPE})`;
/** Stable bounded diagnostic label; PostgreSQL hashes it to a 64-bit advisory key. */
const LOCK_NAME_MAX = 64;

/**
 * The name of the lock that makes one dispatcher active per database. Lock labels are
 * shared by the whole server, so the database name is part of it: two databases on one server
 * (production and staging, or two test databases) do not block each other.
 */
export function outboxLockName(database: string): string {
  const name = LOCK_PREFIX + database;
  if (name.length <= LOCK_NAME_MAX) return name;
  const hash = createHash('sha256').update(database).digest('hex');
  return LOCK_PREFIX + hash.slice(0, LOCK_NAME_MAX - LOCK_PREFIX.length);
}

/**
 * Dispatches undispatched events until `signal` aborts, then resolves. Never rejects: database
 * and handler errors are logged and retried. See the top of this file for the guarantees.
 */
export async function runDispatcher(opts: DispatcherOptions): Promise<void> {
  const { db, handlers, signal } = opts;
  const batchSize = opts.batchSize ?? 100;
  const pollMs = opts.pollMs ?? 250;
  const lockRetryMs = opts.lockRetryMs ?? 5000;
  const backoffInitialMs = opts.backoff?.initialMs ?? 1000;
  const backoffMaxMs = opts.backoff?.maxMs ?? 30_000;
  const now = opts.now ?? (() => new Date());
  const sleep = opts.sleep ?? defaultSleep;
  const log = opts.logger ?? jsonLogger;

  /** Failed attempts in a row; decides the next pause. */
  let failures = 0;
  const backOff = async () => {
    const ms = Math.min(backoffInitialMs * 2 ** failures, backoffMaxMs);
    failures++;
    await sleep(ms, signal);
  };

  /** Dispatches while this process holds the lock. Returns when it is lost or `signal` aborts. */
  const dispatchWhileHeld = async (lock: OutboxLock): Promise<void> => {
    while (!signal.aborted) {
      const batch = (await db
        .select()
        .from(events)
        .where(isNull(events.dispatchedAt))
        .orderBy(isImportEvent, asc(events.seq))
        .limit(batchSize)) as StoredEvent[];
      let failed = false;
      for (const event of batch) {
        if (signal.aborted) return;
        let lost = false;
        let busy = false;
        const failure = await lock.transaction(async (tx) => {
          const [claimed] = await tx
            .select()
            .from(events)
            .where(and(eq(events.id, event.id), isNull(events.dispatchedAt)))
            .for('no key update', { skipLocked: true });
          // Never overtake an in-flight lower sequence after a mutex connection disappears.
          if (!claimed) {
            busy = true;
            return null;
          }
          if (!(await lock.isHeld())) {
            lost = true;
            return null;
          }
          const result = await runHandlers(claimed as StoredEvent);
          if (result) return result;
          if (!(await lock.isHeld())) {
            lost = true;
            return null;
          }
          await tx
            .update(events)
            .set({ dispatchedAt: now() })
            .where(and(eq(events.id, event.id), isNull(events.dispatchedAt)));
          return null;
        });
        if (lost) {
          log.warn('outbox lock lost; another worker may take over', { lock: lock.name });
          return;
        }
        if (busy) {
          await sleep(pollMs, signal);
          break;
        }
        if (failure) {
          failed = true;
          log.error('event handler failed; the event will be retried', {
            handler: failure.name,
            eventId: event.id,
            eventType: event.type,
            seq: event.seq,
            attempt: failures + 1,
            error: describeError(failure.error),
          });
          await backOff();
          break;
        }
        failures = 0;
      }

      if (!failed && batch.length < batchSize) {
        // Also keeps the lock from changing hands unnoticed while there is nothing to do.
        if (!(await lock.isHeld())) {
          log.warn('outbox lock lost; another worker may take over', { lock: lock.name });
          return;
        }
        await sleep(pollMs, signal);
      }
    }
  };

  const runHandlers = async (
    event: StoredEvent,
  ): Promise<{ name: string; error: unknown } | null> => {
    for (const handler of handlers) {
      try {
        await handler.handle(event);
      } catch (error) {
        return { name: handler.name, error };
      }
    }
    return null;
  };

  let idleLogged = false;
  while (!signal.aborted) {
    let lock: OutboxLock | null;
    try {
      lock = await acquireLock(db);
    } catch (error) {
      log.error('could not ask for the outbox lock', { error: describeError(error) });
      await sleep(lockRetryMs, signal);
      continue;
    }
    if (!lock) {
      if (!idleLogged) log.info('another worker holds the outbox lock; standing by');
      idleLogged = true;
      await sleep(lockRetryMs, signal);
      continue;
    }

    idleLogged = false;
    log.info('outbox lock acquired; dispatching', { lock: lock.name });
    try {
      await dispatchWhileHeld(lock);
    } catch (error) {
      // A database error (read or mark). Nothing was skipped: whatever was not marked is read again.
      log.error('outbox dispatch interrupted', { error: describeError(error) });
    } finally {
      await lock.release();
    }
    if (!signal.aborted) await sleep(lockRetryMs, signal);
  }
}

type OutboxLock = {
  name: string;
  transaction<T>(action: (tx: Tx) => Promise<T>): Promise<T>;
  /** False when the lock is gone, for whatever reason (also when its connection is). */
  isHeld(): Promise<boolean>;
  /** Frees the lock and its connection. Never rejects. */
  release(): Promise<void>;
};

/**
 * Tries once (no waiting) to take the outbox lock. A PostgreSQL advisory lock belongs to one connection,
 * so the lock gets a connection of its own, kept out of the pool until `release`. Returns null
 * when another connection holds it. When the connection closes for any reason (the worker died,
 * the network dropped), PostgreSQL frees the lock by itself.
 */
async function acquireLock(db: Db): Promise<OutboxLock | null> {
  const connection = await db.$client.connect();
  let connectionLost = false;
  const onConnectionError = () => {
    connectionLost = true;
  };
  connection.on('error', onConnectionError);
  let released = false;
  const releaseConnection = (destroy = false) => {
    if (released) return;
    released = true;
    connection.removeListener('error', onConnectionError);
    connection.release(destroy);
  };
  const one = async <T>(query: string, values: unknown[] = []): Promise<T | undefined> => {
    const { rows: result } = await connection.query(query, values);
    return (result as unknown as T[])[0];
  };

  let name: string;
  try {
    const database = (await one<{ name: string | null }>('SELECT current_database() AS name'))
      ?.name;
    if (!database) throw new Error('The connection has no database selected');
    name = outboxLockName(database);
    const got = (
      await one<{ got: boolean | null }>(
        'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS got',
        [name],
      )
    )?.got;
    if (got !== true) {
      releaseConnection();
      return null;
    }
  } catch (error) {
    // Never back into the pool in an unknown state.
    releaseConnection(true);
    throw error;
  }

  return {
    name,
    transaction: (action) => connectionDb(connection).transaction(action),
    async isHeld() {
      if (connectionLost) return false;
      try {
        const row = await one<{ held: boolean | null }>(
          "SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory' AND granted AND classid::bigint=((hashtextextended($1,0)>>32)&4294967295) AND objid::bigint=(hashtextextended($1,0)&4294967295) AND objsubid=1) AS held",
          [name],
        );
        return row?.held === true;
      } catch {
        return false;
      }
    },
    async release() {
      try {
        await connection.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [name]);
        releaseConnection();
      } catch {
        // Closing the connection frees the lock too; a pooled connection must never keep it.
        releaseConnection(true);
      }
    },
  };
}

async function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  await delay(ms, undefined, { signal }).catch(() => undefined);
}

/** The error's stack, without the values of a failed query (see apps/api/src/http/log.ts). */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { stack, message } = errorLogSerializer(error);
  return stack || message;
}

function jsonLine(level: string, message: string, fields?: Record<string, unknown>): string {
  return JSON.stringify({ time: new Date().toISOString(), level, message, ...fields });
}

/** One JSON object per line: info to stdout, warn and error to stderr. */
export const jsonLogger: DispatcherLogger = {
  info: (message, fields) => console.log(jsonLine('info', message, fields)),
  warn: (message, fields) => console.warn(jsonLine('warn', message, fields)),
  error: (message, fields) => console.error(jsonLine('error', message, fields)),
};
