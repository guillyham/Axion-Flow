// Real pgvector storage, fake embeddings by default; no model assets or remote calls.
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SearchDatabase, SearchSql } from './index-store.js';
import { requestTaskIndex } from './index-store.js';
import { fakeEmbedder } from './fake-embedder.js';
import { indexTask, indexPendingBatch } from './indexer.js';
import { indexVersion, type Embedder } from './embedding.js';
let pg: PGlite, db: SearchDatabase;
const embedder = fakeEmbedder();
/**
 * The search tables, their indexes and the vector switch exactly as the baseline creates them.
 * The tables they point at (companies, tasks, people, comments) are small stand-ins below.
 */
async function baselineSearchStatements(): Promise<string> {
  const baseline = await readFile(
    new URL('../../../../packages/db/migrations/0000_baseline.sql', import.meta.url),
    'utf8',
  );
  return baseline
    .split('--> statement-breakpoint')
    .filter((statement) => /task_search_|rr_enable_task_vectors/.test(statement))
    .join('\n');
}
beforeEach(async () => {
  pg = new PGlite({ extensions: { vector, pg_trgm } });
  // The baseline's folding function, as the comment passages' content_folded column needs it.
  await pg.exec(
    `CREATE EXTENSION vector; CREATE EXTENSION pg_trgm; CREATE FUNCTION rr_fold(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower(value) $$; CREATE TABLE companies(id char(26) PRIMARY KEY); INSERT INTO companies VALUES('company'); CREATE TABLE tasks(id char(26) PRIMARY KEY,company_id char(26) REFERENCES companies(id),title text,description text); INSERT INTO tasks VALUES('task','company','Pix','Pagamento recorrente'); CREATE TABLE users(id char(26) PRIMARY KEY,name text,is_bot boolean NOT NULL DEFAULT false); INSERT INTO users VALUES('ana','Ana',false),('robot','Robô',true); CREATE TABLE task_comments(id char(26) PRIMARY KEY,task_id char(26) REFERENCES tasks(id),author_id char(26) REFERENCES users(id),body text,created_at timestamptz(3) NOT NULL DEFAULT now());`,
  );
  await pg.exec(await baselineSearchStatements());
  const query: SearchSql['query'] = async (text, values) => pg.query(text, values);
  db = {
    query,
    transaction: (run) =>
      pg.transaction((tx) => run({ query: async (text, values) => tx.query(text, values) })),
  };
});
afterEach(async () => pg.close());
test('stores vector(384), metadata and HNSW; replay and out-of-order events are idempotent', async () => {
  await requestTaskIndex(db, 'task', 20);
  expect(await indexTask(db, embedder, 'task')).toBe('indexed');
  await requestTaskIndex(db, 'task', 10);
  expect(await indexTask(db, embedder, 'task')).toBe('unchanged');
  const {
    rows: [row],
  } = await pg.query<{ dims: number; model_version: string; content: string }>(
    `SELECT vector_dims(embedding) AS dims,model_version,content FROM task_search_chunks`,
  );
  expect(row).toMatchObject({
    dims: 384,
    model_version: indexVersion(embedder.model),
    content: 'Pix Pagamento recorrente',
  });
  expect(
    (await pg.query(`SELECT 1 FROM pg_indexes WHERE indexname='task_search_embedding_hnsw'`)).rows,
  ).toHaveLength(1);
  expect(
    (await pg.query(`SELECT requested_seq,indexed_seq FROM task_search_state`)).rows[0],
  ).toEqual({ requested_seq: 20, indexed_seq: 20 });
});
test('an edit during inference cannot overwrite newer text or a newer queued event', async () => {
  await requestTaskIndex(db, 'task', 1);
  const racing = {
    ...embedder,
    async embed(texts: string[], kind: 'query' | 'passage') {
      await pg.query(`UPDATE tasks SET description='Cobrança nova' WHERE id='task'`);
      await requestTaskIndex(db, 'task', 2);
      return embedder.embed(texts, kind);
    },
  };
  expect(await indexTask(db, racing, 'task')).toBe('stale');
  expect((await pg.query('SELECT * FROM task_search_chunks')).rows).toEqual([]);
  expect(await indexTask(db, embedder, 'task')).toBe('indexed');
  await requestTaskIndex(db, 'task', 1);
  expect(await indexTask(db, embedder, 'task')).toBe('unchanged');
  expect((await pg.query('SELECT content FROM task_search_chunks')).rows[0]).toEqual({
    content: 'Pix Cobrança nova',
  });
});
test('deletion during inference and delayed replay never resurrect an indexed task', async () => {
  await requestTaskIndex(db, 'task', 1);
  const deleting = {
    ...embedder,
    async embed(texts: string[], kind: 'query' | 'passage') {
      await pg.query(`DELETE FROM tasks WHERE id='task'`);
      return embedder.embed(texts, kind);
    },
  };
  expect(await indexTask(db, deleting, 'task')).toBe('deleted');
  await requestTaskIndex(db, 'task', 2);
  expect((await pg.query('SELECT * FROM task_search_state')).rows).toEqual([]);
  expect((await pg.query('SELECT * FROM task_search_chunks')).rows).toEqual([]);
});
test('changing one chunk reuses other hashes and model changes rebuild all chunks', async () => {
  await pg.query(`UPDATE tasks SET description=$1 WHERE id='task'`, [
    Array.from({ length: 600 }, (_, i) => `palavra${i}`).join(' '),
  ]);
  await requestTaskIndex(db, 'task', 1);
  await indexTask(db, embedder, 'task');
  const seen: string[] = [];
  const tracking = {
    ...embedder,
    async embed(texts: string[], kind: 'query' | 'passage') {
      seen.push(...texts);
      return embedder.embed(texts, kind);
    },
  };
  await pg.query(`UPDATE tasks SET description=description || ' extra' WHERE id='task'`);
  await requestTaskIndex(db, 'task', 2);
  await indexTask(db, tracking, 'task');
  expect(seen).toHaveLength(1);
  seen.length = 0;
  await indexTask(db, { ...tracking, model: { ...embedder.model, revision: 'v2' } }, 'task');
  expect(seen).toHaveLength(4);
});
test('one bad task is retried with backoff without holding up other index jobs', async () => {
  await pg.query(`INSERT INTO tasks VALUES('other','company','Outro','Texto')`);
  await requestTaskIndex(db, 'task', 1);
  await requestTaskIndex(db, 'other', 2);
  let errors = 0;
  expect(
    await indexPendingBatch(
      db,
      {
        ...embedder,
        async embed(texts, kind) {
          if (texts.some((text) => text.includes('Pix'))) throw new Error('fixture');
          return embedder.embed(texts, kind);
        },
      },
      { onError: () => errors++ },
    ),
  ).toBe(2);
  expect(errors).toBe(1);
  expect(
    (await pg.query<{ task_id: string }>('SELECT task_id FROM task_search_chunks')).rows.map(
      (row) => String(row.task_id).trim(),
    ),
  ).toEqual(['other']);
});

test('batch indexing publishes multiple tasks with bounded SQL round trips', async () => {
  for (let i = 0; i < 10; i++) {
    await pg.query(`INSERT INTO tasks VALUES($1,'company',$2,'Texto')`, [
      `batch${i}`,
      `Tarefa ${i}`,
    ]);
    await requestTaskIndex(db, `batch${i}`, 1);
  }
  let queries = 0;
  const tracked: SearchDatabase = {
    query: async (text, values) => {
      queries++;
      return db.query(text, values);
    },
    transaction: (run) =>
      db.transaction((client) =>
        run({
          query: async (text, values) => {
            queries++;
            return client.query(text, values);
          },
        }),
      ),
  };
  expect(await indexPendingBatch(tracked, embedder)).toBe(10);
  expect(queries).toBeLessThan(20);
});

test("people's comments become passages of their task; bot comments never do", async () => {
  await pg.query(
    `INSERT INTO task_comments(id,task_id,author_id,body) VALUES('c-ana','task','ana','<p>Cobrança via Pix automático</p>'),('c-bot','task','robot','<p>Webhook recebido</p>')`,
  );
  await requestTaskIndex(db, 'task', 1);
  expect(await indexTask(db, embedder, 'task')).toBe('indexed');
  const { rows } = await pg.query<{ content: string; comment_id: string | null }>(
    `SELECT content,rtrim(comment_id) AS comment_id FROM task_search_chunks ORDER BY chunk_number`,
  );
  expect(rows).toEqual([
    { content: 'Pix Pagamento recorrente', comment_id: null },
    { content: 'Cobrança via Pix automático', comment_id: 'c-ana' },
  ]);
});

test('editing a comment changes the source, so the task is indexed again', async () => {
  await pg.query(
    `INSERT INTO task_comments(id,task_id,author_id,body) VALUES('c-ana','task','ana','Primeira versão')`,
  );
  await requestTaskIndex(db, 'task', 1);
  await indexTask(db, embedder, 'task');
  await pg.query(`UPDATE task_comments SET body='Versão corrigida' WHERE id='c-ana'`);
  await requestTaskIndex(db, 'task', 2);
  expect(await indexTask(db, embedder, 'task')).toBe('indexed');
  const { rows } = await pg.query<{ content: string }>(
    `SELECT content FROM task_search_chunks WHERE comment_id='c-ana'`,
  );
  expect(rows).toEqual([{ content: 'Versão corrigida' }]);
});

test('the model embeds a passage without its pasted code, while the stored passage keeps it', async () => {
  await pg.query(
    `UPDATE tasks SET description='A prefeitura rejeitava a nota de serviço. { "code": "E01", "message": "Rejeitada" }' WHERE id='task'`,
  );
  const embedded: string[] = [];
  const recording: Embedder = {
    model: embedder.model,
    async embed(texts, kind) {
      if (kind === 'passage') embedded.push(...texts);
      return embedder.embed(texts, kind);
    },
  };
  await requestTaskIndex(db, 'task', 1);
  expect(await indexTask(db, recording, 'task')).toBe('indexed');
  const { rows } = await pg.query<{ content: string }>(`SELECT content FROM task_search_chunks`);
  expect(rows[0]!.content).toContain('"code"');
  expect(embedded).toEqual(['Pix A prefeitura rejeitava a nota de serviço.']);
});

/** Adds a task to the stand-in table and queues it, as if asked for `hoursAgo` hours ago. */
async function queueTask(taskId: string, seq: number, hoursAgo: number): Promise<void> {
  await pg.query(`INSERT INTO tasks VALUES($1,'company',$2,'Texto')`, [taskId, taskId]);
  await requestTaskIndex(db, taskId, seq);
  await pg.query(
    `UPDATE task_search_state SET requested_at=now()-make_interval(mins=>$2) WHERE task_id=$1`,
    [taskId, Math.round(hoursAgo * 60)],
  );
}

async function indexedTaskIds(): Promise<string[]> {
  const { rows } = await pg.query<{ task_id: string }>(
    'SELECT task_id FROM task_search_state WHERE indexed_seq>=requested_seq ORDER BY task_id',
  );
  return rows.map((row) => String(row.task_id).trim());
}

test('outside the backlog hours only recent requests are indexed, the newest first', async () => {
  await queueTask('backlog', 1, 30);
  await queueTask('morning', 2, 1);
  await queueTask('justnow', 3, 0);

  expect(await indexPendingBatch(db, embedder, { backlog: false, limit: 1 })).toBe(1);
  expect(await indexedTaskIds()).toEqual(['justnow']);
  expect(await indexPendingBatch(db, embedder, { backlog: false })).toBe(1);
  expect(await indexedTaskIds()).toEqual(['justnow', 'morning']);
  expect(await indexPendingBatch(db, embedder, { backlog: false })).toBe(0);

  expect(await indexPendingBatch(db, embedder, { backlog: true })).toBe(1);
  expect(await indexedTaskIds()).toEqual(['backlog', 'justnow', 'morning']);
});

test('in the backlog hours recent requests still go before the older backlog', async () => {
  await queueTask('backlog', 1, 30);
  await queueTask('justnow', 2, 0);

  expect(await indexPendingBatch(db, embedder, { backlog: true, limit: 1 })).toBe(1);
  expect(await indexedTaskIds()).toEqual(['justnow']);
});

test('a new revision of a waiting task makes it a recent request; a replayed one does not', async () => {
  await queueTask('replayed', 5, 30);
  await queueTask('edited', 5, 30);
  await requestTaskIndex(db, 'replayed', 4);
  await requestTaskIndex(db, 'edited', 6);

  expect(await indexPendingBatch(db, embedder, { backlog: false })).toBe(1);
  expect(await indexedTaskIds()).toEqual(['edited']);
});
