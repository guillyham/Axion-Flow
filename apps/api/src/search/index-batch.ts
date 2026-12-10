// Batch inference/publication keeps initial indexing bounded without one transaction per task.
import { createHash } from 'node:crypto';
import { taskSearchChunks, type SearchComment } from './chunking.js';
import { embeddingBatches } from './embedding-batches.js';
import { checkEmbedding, type Embedder } from './embedding.js';
import type { SearchDatabase, SearchSql } from './index-store.js';
import { withoutPastedCode } from './readable-excerpt.js';
export const sourceHash = (
  title: string,
  description: string | null,
  comments: SearchComment[] = [],
) =>
  createHash('sha256')
    .update(JSON.stringify([title, description, comments]))
    .digest('hex');

/**
 * The comments search reads, oldest first, per task: those written by people. Integration bots'
 * comments are machine output (webhook echoes, sync notes) and stay out of answers.
 */
async function peopleComments(db: SearchSql, ids: string[]): Promise<Map<string, SearchComment[]>> {
  const { rows } = await db.query<{ task_id: string; id: string; body: string }>(
    `SELECT c.task_id,c.id,c.body FROM task_comments c JOIN users u ON u.id=c.author_id WHERE c.task_id=ANY($1::bpchar[]) AND NOT u.is_bot ORDER BY c.task_id,c.created_at,c.id`,
    [ids],
  );
  const byTask = new Map<string, SearchComment[]>();
  for (const row of rows) {
    const taskId = row.task_id.trimEnd();
    byTask.set(taskId, [...(byTask.get(taskId) ?? []), { id: row.id.trimEnd(), body: row.body }]);
  }
  return byTask;
}
type IndexResult = 'indexed' | 'unchanged' | 'stale' | 'deleted';
type Snapshot = {
  id: string;
  company_id: string;
  title: string;
  description: string | null;
  requested_seq: string;
  indexed_seq: string;
  index_version: string;
  source_hash: string;
};
export async function indexTaskBatch(
  db: SearchDatabase,
  embedder: Embedder,
  ids: string[],
  vectors: boolean,
  version: string,
): Promise<Map<string, IndexResult>> {
  const { rows: snapshots } = await db.query<Snapshot>(
    `SELECT t.id,t.company_id,t.title,t.description,s.requested_seq,s.indexed_seq,s.index_version,s.source_hash FROM tasks t JOIN task_search_state s ON s.task_id=t.id WHERE t.id=ANY($1::bpchar[]) ORDER BY t.id`,
    [ids],
  );
  for (const row of snapshots) row.id = row.id.trimEnd();
  const comments = await peopleComments(db, ids);
  const hashOf = (row: Snapshot) =>
    sourceHash(row.title, row.description, comments.get(row.id) ?? []);
  const pending = snapshots.filter(
    (row) =>
      row.index_version !== version ||
      row.source_hash !== hashOf(row) ||
      Number(row.indexed_seq) < Number(row.requested_seq),
  );
  const results = new Map<string, IndexResult>(ids.map((id) => [id, 'deleted']));
  for (const row of snapshots)
    results.set(row.id, pending.some((item) => item.id === row.id) ? 'stale' : 'unchanged');
  if (!pending.length) return results;
  const prepared = pending.map((row) => ({
    row,
    hash: hashOf(row),
    chunks: taskSearchChunks(row.title, row.description, comments.get(row.id) ?? []),
  }));
  const cached = await prepareEmbeddings(db, embedder, prepared, vectors, version, ids);
  await publishPrepared(db, embedder, prepared, cached, vectors, version, ids, results);
  return results;
}

type PreparedTask = { row: Snapshot; hash: string; chunks: ReturnType<typeof taskSearchChunks> };
async function prepareEmbeddings(
  db: SearchDatabase,
  embedder: Embedder,
  prepared: PreparedTask[],
  vectors: boolean,
  version: string,
  ids: string[],
): Promise<Map<string, number[]>> {
  const cached = new Map<string, number[]>();
  if (vectors) {
    const { rows } = await db.query<{ content_hash: string; embedding: string | null }>(
      `SELECT content_hash,embedding::text FROM task_search_chunks WHERE task_id=ANY($1::bpchar[]) AND model_name=$2 AND model_version=$3 AND embedding IS NOT NULL`,
      [ids, embedder.model.name, version],
    );
    for (const row of rows) cached.set(row.content_hash, JSON.parse(row.embedding!) as number[]);
    const missing = [
      ...new Map(
        prepared
          .flatMap((item) => item.chunks)
          .filter((chunk) => !cached.has(chunk.contentHash))
          .map((chunk) => [chunk.contentHash, chunk]),
      ).values(),
    ].sort((a, b) => a.content.length - b.content.length);
    // The stored passage keeps its code for quoting; the model sees its prose only.
    const readable = missing.map((chunk) => ({ chunk, text: withoutPastedCode(chunk.content) }));
    for (const batch of embeddingBatches(readable, (item) => item.text)) {
      const result = await embedder.embed(
        batch.map((item) => item.text),
        'passage',
      );
      if (result.length !== batch.length) throw new Error('Embedding batch size mismatch');
      batch.forEach((item, index) =>
        cached.set(item.chunk.contentHash, checkEmbedding(result[index]!)),
      );
    }
  }
  return cached;
}
async function publishPrepared(
  db: SearchDatabase,
  embedder: Embedder,
  prepared: PreparedTask[],
  cached: Map<string, number[]>,
  vectors: boolean,
  version: string,
  ids: string[],
  results: Map<string, IndexResult>,
): Promise<void> {
  await db.transaction(async (client) => {
    const { rows: current } = await client.query<{
      id: string;
      title: string;
      description: string | null;
    }>('SELECT id,title,description FROM tasks WHERE id=ANY($1::bpchar[]) ORDER BY id FOR SHARE', [
      ids,
    ]);
    const { rows: states } = await client.query<{ task_id: string; requested_seq: string }>(
      'SELECT task_id,requested_seq FROM task_search_state WHERE task_id=ANY($1::bpchar[]) ORDER BY task_id FOR UPDATE',
      [ids],
    );
    // Re-read the comments too: one edited during inference makes this snapshot stale.
    const currentComments = await peopleComments(client, ids);
    const sources = new Map(
      current.map((row) => {
        const id = row.id.trimEnd();
        return [id, sourceHash(row.title, row.description, currentComments.get(id) ?? [])];
      }),
    );
    const revisions = new Map(
      states.map((row) => [row.task_id.trimEnd(), String(row.requested_seq)]),
    );
    for (const item of prepared) if (!sources.has(item.row.id)) results.set(item.row.id, 'deleted');
    const ready = prepared.filter(
      (item) =>
        sources.get(item.row.id) === item.hash &&
        revisions.get(item.row.id) === String(item.row.requested_seq),
    );
    if (!ready.length) return;
    await replaceChunks(client, ready, cached, embedder.model.name, vectors, version);
    const values: unknown[] = [version],
      tuples = ready.map((item) => {
        const offset = values.length;
        values.push(item.row.id, item.hash);
        return `($${offset + 1}::bpchar,$${offset + 2}::text)`;
      });
    for (const item of ready) results.set(item.row.id, 'indexed');
    await client.query(
      `UPDATE task_search_state s SET indexed_seq=requested_seq,index_version=$1,source_hash=v.hash,indexed_at=now(),attempts=0,next_attempt_at=now() FROM (VALUES ${tuples.join(',')}) v(id,hash) WHERE s.task_id=v.id`,
      values,
    );
  });
}

async function replaceChunks(
  client: SearchSql,
  ready: PreparedTask[],
  cached: Map<string, number[]>,
  modelName: string,
  vectors: boolean,
  version: string,
): Promise<void> {
  await client.query('DELETE FROM task_search_chunks WHERE task_id=ANY($1::bpchar[])', [
    ready.map((item) => item.row.id),
  ]);
  const all = ready.flatMap((item) => item.chunks.map((chunk) => ({ item, chunk })));
  for (let start = 0; start < all.length; start += 100) {
    const values: unknown[] = [],
      tuples: string[] = [];
    for (const { item, chunk } of all.slice(start, start + 100)) {
      const offset = values.length;
      values.push(
        item.row.id,
        chunk.number,
        item.row.company_id,
        chunk.content,
        chunk.contentHash,
        vectors ? modelName : 'text',
        version,
        chunk.commentId,
      );
      if (vectors) values.push(JSON.stringify(cached.get(chunk.contentHash)));
      tuples.push(
        '(' +
          Array.from(
            { length: vectors ? 9 : 8 },
            (_, i) => `$${offset + i + 1}${vectors && i === 8 ? '::vector' : ''}`,
          ).join(',') +
          ')',
      );
    }
    await client.query(
      `INSERT INTO task_search_chunks(task_id,chunk_number,company_id,content,content_hash,model_name,model_version,comment_id${vectors ? ',embedding' : ''}) VALUES ${tuples.join(',')}`,
      values,
    );
  }
}
