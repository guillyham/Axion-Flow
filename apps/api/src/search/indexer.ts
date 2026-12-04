// Snapshot outside the transaction; publish only if both source and queued revision still match.
import { indexTaskBatch } from './index-batch.js';
export { sourceHash } from './index-batch.js';
import { indexVersion, type Embedder, TEXT_INDEX_VERSION } from './embedding.js';
import { hasTaskVectors, type SearchDatabase } from './index-store.js';
export async function indexTask(
  db: SearchDatabase,
  embedder: Embedder,
  taskId: string,
  vectors?: boolean,
): Promise<'indexed' | 'unchanged' | 'stale' | 'deleted'> {
  const enabled = vectors ?? (await hasTaskVectors(db));
  const version = enabled ? indexVersion(embedder.model) : TEXT_INDEX_VERSION;
  return (await indexTaskBatch(db, embedder, [taskId], enabled, version)).get(taskId) ?? 'deleted';
}
export async function indexPendingBatch(
  db: SearchDatabase,
  embedder: Embedder,
  options: { limit?: number; onError?: (error: unknown) => void } = {},
): Promise<number> {
  const vectors = await hasTaskVectors(db);
  const version = vectors ? indexVersion(embedder.model) : TEXT_INDEX_VERSION;
  const { rows } = await db.query<{ task_id: string }>(
    `(SELECT task_id FROM task_search_state WHERE indexed_seq<requested_seq AND next_attempt_at<=now() ORDER BY requested_at,task_id LIMIT $2) UNION ALL (SELECT task_id FROM task_search_state WHERE indexed_seq>=requested_seq AND index_version<>$1 AND next_attempt_at<=now() ORDER BY requested_at,task_id LIMIT $2) LIMIT $2`,
    [version, options.limit ?? 16],
  );
  try {
    await indexTaskBatch(
      db,
      embedder,
      rows.map((row) => row.task_id),
      vectors,
      version,
    );
    return rows.length;
  } catch {
    /* Isolate a failing task below, so healthy jobs still progress. */
  }
  for (const row of rows) {
    try {
      await indexTask(db, embedder, row.task_id, vectors);
    } catch (error) {
      await db.query(
        `UPDATE task_search_state SET attempts=attempts+1,next_attempt_at=now()+make_interval(secs=>least(300,power(2,least(attempts,8))::integer)) WHERE task_id=$1`,
        [row.task_id],
      );
      options.onError?.(error);
    }
  }
  return rows.length;
}
