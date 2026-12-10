// A rebuildable projection. Domain commands/events remain the only source of task state.
import type { Db } from '@rr/db';
export interface SearchSql {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: T[] }>;
}
export interface SearchDatabase extends SearchSql {
  transaction<T>(run: (client: SearchSql) => Promise<T>): Promise<T>;
}
export function searchDatabase(db: Db): SearchDatabase {
  return {
    query: (text, values) => db.$client.query(text, values),
    async transaction(run) {
      const client = await db.$client.connect();
      try {
        await client.query('BEGIN');
        const result = await run(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
export async function hasTaskVectors(db: SearchSql): Promise<boolean> {
  const result = await db.query<{ enabled: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='task_search_chunks' AND column_name='embedding') AS enabled`,
  );
  return result.rows[0]?.enabled === true;
}
export async function requestTaskIndex(db: SearchSql, taskId: string, seq: number): Promise<void> {
  // FK-backed existence check: a delayed create/update cannot resurrect a deleted task.
  // A newer revision is a fresh request (requested_at), so an edit is never stuck behind the
  // backlog (indexer.ts); a replayed older event changes nothing.
  await db.query(
    `INSERT INTO task_search_state(task_id,requested_seq) SELECT id,$2 FROM tasks WHERE id=$1
 ON CONFLICT(task_id) DO UPDATE SET requested_seq=greatest(task_search_state.requested_seq,excluded.requested_seq),
 next_attempt_at=CASE WHEN excluded.requested_seq>task_search_state.requested_seq THEN now() ELSE task_search_state.next_attempt_at END,
 requested_at=CASE WHEN excluded.requested_seq>task_search_state.requested_seq THEN now() ELSE task_search_state.requested_at END`,
    [taskId, seq],
  );
}
