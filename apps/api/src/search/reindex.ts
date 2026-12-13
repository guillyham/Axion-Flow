// Resumable identifier cursor. The queue remains authoritative if a task changes during the scan.
import { indexVersion, type Embedder, TEXT_INDEX_VERSION } from './embedding.js';
import { indexPendingBatch } from './indexer.js';
import { hasTaskVectors, type SearchDatabase } from './index-store.js';
export async function enqueueReindex(
  db: SearchDatabase,
  version: string,
  options: { batchSize?: number; restart?: boolean; onProgress?: (processed: number) => void } = {},
): Promise<number> {
  if (options.restart)
    await db.query('DELETE FROM task_search_reindex WHERE index_version=$1', [version]);
  await db.query(
    'INSERT INTO task_search_reindex(index_version) VALUES($1) ON CONFLICT DO NOTHING',
    [version],
  );
  let processed = 0;
  while (true) {
    const result = await db.transaction(async (client) => {
      const {
        rows: [state],
      } = await client.query<{
        last_task_id: string | null;
        completed: boolean;
        processed: number;
      }>('SELECT * FROM task_search_reindex WHERE index_version=$1 FOR UPDATE', [version]);
      if (state!.completed) return { done: true, processed: state!.processed };
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM tasks WHERE ($1::text IS NULL OR id COLLATE "C">$1 COLLATE "C") ORDER BY id COLLATE "C" LIMIT $2`,
        [state!.last_task_id, options.batchSize ?? 250],
      );
      if (rows.length) {
        const ids = rows.map((row) => row.id);
        await client.query(
          `INSERT INTO task_search_state(task_id,requested_seq) SELECT t.id,coalesce((SELECT max(seq) FROM events e WHERE e.entity_id=t.id),0) FROM tasks t WHERE t.id=ANY($1::bpchar[]) ON CONFLICT(task_id) DO UPDATE SET requested_seq=greatest(task_search_state.requested_seq,excluded.requested_seq),indexed_seq=CASE WHEN $2::boolean THEN -1 ELSE task_search_state.indexed_seq END,next_attempt_at=now()`,
          [ids, options.restart ?? false],
        );
      }
      const done = rows.length === 0,
        total = state!.processed + rows.length;
      await client.query(
        'UPDATE task_search_reindex SET last_task_id=coalesce($2,last_task_id),completed=$3,processed=$4,updated_at=now() WHERE index_version=$1',
        [version, rows.at(-1)?.id ?? null, done, total],
      );
      return { done, processed: total };
    });
    processed = result.processed;
    options.onProgress?.(processed);
    if (result.done) return processed;
  }
}
/**
 * The index version a reindex builds: the embedder's where the passages hold vectors (pgvector),
 * else the text-only one. An interrupted reindex resumes only the checkpoint of this version.
 */
export async function reindexVersion(db: SearchDatabase, embedder: Embedder): Promise<string> {
  return (await hasTaskVectors(db)) ? indexVersion(embedder.model) : TEXT_INDEX_VERSION;
}
export async function reindex(
  db: SearchDatabase,
  embedder: Embedder,
  options: { batchSize?: number; restart?: boolean; onProgress?: (message: string) => void } = {},
): Promise<void> {
  await db.query('SELECT rr_enable_task_vectors()');
  const vector = await hasTaskVectors(db),
    version = await reindexVersion(db, embedder);
  const log = options.onProgress ?? (() => {});
  if (!vector)
    log('pgvector unavailable: indexing text passages only. Install vector, then rerun to embed.');
  await enqueueReindex(db, version, {
    ...options,
    batchSize: Math.max(250, options.batchSize ?? 250),
    onProgress: (processed) => log(`Queued ${processed} tasks`),
  });
  let failures = 0,
    indexed = 0;
  while (true) {
    const count = await indexPendingBatch(db, embedder, {
      limit: options.batchSize ?? 16,
      onError: () => failures++,
    });
    indexed += count;
    if (count) log(`Processed ${indexed} tasks; failed attempts ${failures}`);
    if (!count) break;
  }
  const {
    rows: [remaining],
  } = await db.query<{ count: string }>(
    `SELECT count(*) AS count FROM task_search_state WHERE indexed_seq<requested_seq OR index_version<>$1`,
    [version],
  );
  if (Number(remaining!.count) > 0)
    throw new Error(
      `Index incomplete: ${remaining!.count} tasks pending retry. Run the same command again to resume.`,
    );
  log('Search index is current.');
}
