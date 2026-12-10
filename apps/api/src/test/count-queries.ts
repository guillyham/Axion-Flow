// How many statements an action costs, for tests that pin "a fixed number of queries, whatever the
// size of the list".
import type { Db } from '@rr/db';

/** Counts the statements `db` sends to PostgreSQL while `action` runs (transactions aside). */
export async function countQueries(db: Db, action: () => Promise<unknown>): Promise<number> {
  const pool = db.$client;
  const original = pool.query;
  let count = 0;
  pool.query = ((...args: Parameters<typeof original>) => {
    count++;
    return (original as (...a: unknown[]) => unknown).apply(pool, args);
  }) as typeof original;
  try {
    await action();
  } finally {
    pool.query = original;
  }
  return count;
}
