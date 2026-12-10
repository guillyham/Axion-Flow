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
/**
 * How long a request counts as recent: someone just created or edited the task and expects to find
 * it. Recent requests are indexed at any hour, newest first; older ones are the backlog (an import,
 * a model change), which the worker may keep for quiet hours (apps/worker/src/backlog-hours.ts).
 */
const RECENT_REQUEST_INTERVAL = "interval '2 hours'";

/**
 * The tasks to index next: recent requests, newest first; then, when `backlog` allows, older
 * requests oldest first and tasks indexed with another version. The parts never overlap, and
 * PostgreSQL keeps the order of UNION ALL parts.
 */
async function nextTaskIds(
  db: SearchDatabase,
  version: string,
  limit: number,
  backlog: boolean,
): Promise<string[]> {
  const waiting = 'indexed_seq<requested_seq AND next_attempt_at<=now()';
  const recent = `(SELECT task_id FROM task_search_state WHERE ${waiting} AND requested_at>now()-${RECENT_REQUEST_INTERVAL} ORDER BY requested_at DESC,task_id LIMIT $1)`;
  const older = `(SELECT task_id FROM task_search_state WHERE ${waiting} AND requested_at<=now()-${RECENT_REQUEST_INTERVAL} ORDER BY requested_at,task_id LIMIT $1)`;
  const otherVersion = `(SELECT task_id FROM task_search_state WHERE indexed_seq>=requested_seq AND index_version<>$2 AND next_attempt_at<=now() ORDER BY requested_at,task_id LIMIT $1)`;
  const { rows } = backlog
    ? await db.query<{ task_id: string }>(
        `${recent} UNION ALL ${older} UNION ALL ${otherVersion} LIMIT $1`,
        [limit, version],
      )
    : await db.query<{ task_id: string }>(recent, [limit]);
  return rows.map((row) => row.task_id);
}

export async function indexPendingBatch(
  db: SearchDatabase,
  embedder: Embedder,
  options: {
    limit?: number;
    onError?: (error: unknown) => void;
    /** Whether the backlog may run now; recent requests always do. Default: yes. */
    backlog?: boolean;
  } = {},
): Promise<number> {
  const vectors = await hasTaskVectors(db);
  const version = vectors ? indexVersion(embedder.model) : TEXT_INDEX_VERSION;
  const taskIds = await nextTaskIds(db, version, options.limit ?? 16, options.backlog ?? true);
  try {
    await indexTaskBatch(db, embedder, taskIds, vectors, version);
    return taskIds.length;
  } catch {
    /* Isolate a failing task below, so healthy jobs still progress. */
  }
  for (const taskId of taskIds) {
    try {
      await indexTask(db, embedder, taskId, vectors);
    } catch (error) {
      await db.query(
        `UPDATE task_search_state SET attempts=attempts+1,next_attempt_at=now()+make_interval(secs=>least(300,power(2,least(attempts,8))::integer)) WHERE task_id=$1`,
        [taskId],
      );
      options.onError?.(error);
    }
  }
  return taskIds.length;
}
