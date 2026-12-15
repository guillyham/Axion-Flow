// Drizzle on node-postgres: UTC sessions, bounded pools and driver-independent domain errors.
import type { SQL } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, types, type PoolClient } from 'pg';
import * as schema from './schema/index.js';
export type Db = NodePgDatabase<typeof schema> & { $client: Pool };
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type DbOptions = {
  /** Default 8. */
  maxConnections?: number;
  /** How long a query waits for a connection; default 10 s. */
  connectionTimeoutMs?: number;
  /**
   * How long a connection stays open without queries; default 10 s, so a command-line tool ends
   * soon after its last query. Long-running services pass `SERVICE_IDLE_TIMEOUT_MS`.
   */
  idleTimeoutMs?: number;
  /** PostgreSQL settings of every connection of this pool, such as `statement_timeout`. */
  settings?: Record<string, string | number>;
};

/**
 * Every connection's settings before the pool's own. JIT off: Linux builds of PostgreSQL compile
 * a query the planner thinks costly, and for this app's short queries the compiling took longer
 * than the query (a manager's Todos os projetos, 26 ms without it, 731 ms with it; 2026-12-13,
 * connection-settings.regression.test.ts).
 */
const CONNECTION_DEFAULTS = { timezone: 'UTC', jit: 'off' };

/**
 * How long the API, the worker and the questions service keep a connection open without queries.
 * With 10 s, a quiet moment closed them all, and the next page's parallel requests each opened one
 * and ran their first queries on its empty caches: a cold page felt slow (owner, 2026-12-14;
 * service-connections.regression.test.ts). Half an hour covers a lunch break; a connection the
 * server or the network drops meanwhile is replaced by the pool (the `error` handler below).
 */
export const SERVICE_IDLE_TIMEOUT_MS = 30 * 60_000;

export function createDb(url: string, options: DbOptions = {}): Db {
  const settings = Object.entries({ ...CONNECTION_DEFAULTS, ...options.settings });
  const pool = new Pool({
    connectionString: url,
    max: options.maxConnections ?? 8,
    idleTimeoutMillis: options.idleTimeoutMs ?? 10000,
    connectionTimeoutMillis: options.connectionTimeoutMs ?? 10000,
    options: settings.map(([name, value]) => `-c ${name}=${value}`).join(' '),
    types: {
      getTypeParser(oid: number, format?: 'text' | 'binary') {
        if (oid === 20 && format !== 'binary')
          return (value: string) => {
            const number = Number(value);
            return Number.isSafeInteger(number) ? number : value;
          };
        // Report views return wall-clock timestamps in the company zone, as the old driver did.
        if (oid === 1114 && format !== 'binary')
          return (value: string) => new Date(value.replace(' ', 'T') + 'Z');
        return types.getTypeParser(oid, format);
      },
    },
  });
  // An idle connection can disappear; subsequent requests reconnect through the pool.
  pool.on('error', () => {});
  return drizzle({ client: pool, schema });
}
/**
 * Opens every connection the pool may hold, so a service's first requests find them ready rather
 * than each opening one (SERVICE_IDLE_TIMEOUT_MS). All at once, since a pool hands a connection to
 * one query at a time; each is given back as soon as its `select 1` answers.
 */
export async function openConnections(db: Db): Promise<void> {
  const pool = db.$client;
  const connections = await Promise.all(
    Array.from({ length: pool.options.max ?? 1 }, () => pool.connect()),
  );
  await Promise.all(connections.map((connection) => connection.query('select 1')));
  for (const connection of connections) connection.release();
}

export async function queryRows<T>(db: Db | Tx, query: SQL): Promise<T[]> {
  return (await db.execute(query)).rows as T[];
}
type DriverError = Error & { code?: string; constraint?: string };
function duplicateEntryError(error: unknown): DriverError | null {
  for (
    let current = error, depth = 0;
    current instanceof Error && depth < 5;
    current = current.cause, depth++
  ) {
    if ((current as DriverError).code === '23505') return current as DriverError;
  }
  return null;
}
export function isDuplicateEntryError(error: unknown): boolean {
  return duplicateEntryError(error) !== null;
}
export function duplicateEntryKey(error: unknown): string | null {
  return duplicateEntryError(error)?.constraint ?? null;
}

export type { PoolClient };

/** Uses a checked-out connection so transaction locks share its lifecycle. */
export function connectionDb(client: PoolClient) {
  return drizzle({ client, schema });
}
