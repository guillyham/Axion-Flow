// How many statements an action costs, for tests that pin "a fixed number of queries, whatever the
// size of the list".
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Db } from '@rr/db';

/**
 * Counts the statements `action` sends to PostgreSQL through `db` (transactions aside). Only its
 * own, followed through its awaits: the app under test also polls `events` for its live relay,
 * and the two statements of a poll that falls inside the action are not its cost.
 */
export async function countQueries(db: Db, action: () => Promise<unknown>): Promise<number> {
  const insideAction = new AsyncLocalStorage<true>();
  const pool = db.$client;
  const original = pool.query;
  let count = 0;
  pool.query = ((...args: Parameters<typeof original>) => {
    if (insideAction.getStore()) count++;
    return (original as (...a: unknown[]) => unknown).apply(pool, args);
  }) as typeof original;
  try {
    await insideAction.run(true, async () => {
      // Awaited in here: a request of `app.inject` starts when it is awaited, not when it is made.
      await action();
    });
  } finally {
    pool.query = original;
  }
  return count;
}
