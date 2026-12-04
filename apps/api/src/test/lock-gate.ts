// For concurrency tests: holds a row lock on a connection of its own, so the commands under test
// all start and then queue up behind it. Releasing it lets them race for the row for real,
// instead of whichever `Promise.all` happened to start first simply finishing first.
import type { Db } from '@rr/db';

export type LockGate = {
  /** Resolves once `count` transactions of this database are waiting for a lock. */
  waitForWaiters(count: number): Promise<void>;
  /** Ends the holding transaction, which lets the waiters through. */
  release(): Promise<void>;
};

const WAIT_LIMIT_MS = 10_000;

/** Locks the row `id` of `table` (`FOR UPDATE`) until `release`. */
export async function holdRowLock(db: Db, table: string, id: string): Promise<LockGate> {
  if (!/^[a-z_]+$/.test(table)) throw new Error('Invalid test table');
  const connection = await db.$client.connect();
  await connection.query('START TRANSACTION');
  await connection.query(`SELECT id FROM "${table}" WHERE id=$1 FOR UPDATE`, [id]);

  return {
    async waitForWaiters(count) {
      const started = Date.now();
      while (Date.now() - started < WAIT_LIMIT_MS) {
        // Lock waits of this test's own database only: other test files share the server.
        const { rows: result } = await db.$client.query(
          `SELECT count(*) AS waiting FROM pg_stat_activity
           WHERE datname=current_database() AND wait_event_type='Lock'`,
        );
        const [row] = result as { waiting: number | string }[];
        if (Number(row?.waiting) >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`Fewer than ${count} transactions queued behind the lock`);
    },
    async release() {
      await connection.query('COMMIT');
      connection.release();
    },
  };
}
