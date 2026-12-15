// The one database connection questions run their searches on. Questions read far more than any
// other screen, so they never use the connections boards and saves wait for, and one connection
// means one PostgreSQL process at most works for them, whatever the number of people asking.
import { createDb, SERVICE_IDLE_TIMEOUT_MS, type Db } from '@rr/db';

/** A search that takes longer is stopped, so no question can hold the line. */
const SEARCH_LIMIT_MS = 10_000;
/** A question's searches wait for each other on the one connection. */
const TURN_LIMIT_MS = 60_000;

export function createQuestionDb(url: string): Db {
  return createDb(url, {
    maxConnections: 1,
    connectionTimeoutMs: TURN_LIMIT_MS,
    idleTimeoutMs: SERVICE_IDLE_TIMEOUT_MS,
    settings: {
      statement_timeout: SEARCH_LIMIT_MS,
      // Questions only read: they can never hold a lock a save waits for.
      default_transaction_read_only: 'on',
      // No helper processes: they would take the CPU other people's screens need.
      max_parallel_workers_per_gather: 0,
    },
  });
}
