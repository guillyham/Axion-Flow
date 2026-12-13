// Regression (2026-12-13): with pgvector, task_search_chunks.embedding came last in a new database
// but before comment_id in production, which ran the retired chain; nothing in CI has pgvector, so
// nobody saw it. Migration 0024 makes rr_enable_task_vectors() put embedding after model_version
// wherever it adds it, moving comment_id and content_folded behind it without losing a passage.
// baseline-equals-retired-chain.regression.test.ts compares the new and the chain databases; this
// covers a database whose pgvector arrives after its passages, as a text-only install that adds it
// later. Needs a test server with pgvector (RR_TEST_POSTGRES_URL); skipped on one without it.
import { newId } from '@rr/shared';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Db } from './client.js';
import { boardStages, boards, companies, taskComments, tasks, users } from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;
let hasVector: boolean;
let companyId: string;
let taskId: string;
let commentId: string;

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  const installed = await db.execute<{ found: boolean }>(
    sql`SELECT EXISTS (SELECT FROM pg_extension WHERE extname = 'vector') AS found`,
  );
  hasVector = installed.rows[0]!.found;
  if (hasVector) await taskWithAComment();
});

afterEach(async () => drop());

async function taskWithAComment() {
  companyId = newId();
  const userId = newId();
  const boardId = newId();
  const stageId = newId();
  taskId = newId();
  commentId = newId();
  await db.insert(companies).values({ id: companyId, name: 'Empresa', timezone: 'UTC' });
  await db.insert(users).values({
    id: userId,
    companyId,
    username: 'ana',
    email: 'a@example.com',
    name: 'Ana',
    role: 'admin',
    profileId: await builtInProfileIdFor(db, companyId, 'admin'),
  });
  await db.insert(boards).values({ id: boardId, companyId, name: 'Produto' });
  await db
    .insert(boardStages)
    .values({ id: stageId, companyId, boardId, name: 'A fazer', position: 'a0' });
  await db.insert(tasks).values({
    id: taskId,
    companyId,
    number: 1,
    title: 'Pagamento',
    boardId,
    stageId,
    position: 'a0',
  });
  await db
    .insert(taskComments)
    .values({ id: commentId, companyId, taskId, authorId: userId, body: 'Entregue', mentions: [] });
}

/** The database as a text-only install leaves it: passages written, no embedding column yet. */
async function passagesWithoutVectors() {
  await db.execute(sql`DROP INDEX task_search_embedding_hnsw`);
  await db.execute(sql`ALTER TABLE task_search_chunks DROP COLUMN embedding`);
  await db.execute(sql`
    INSERT INTO task_search_chunks (task_id, chunk_number, company_id, content, content_hash, model_name, model_version, comment_id)
    VALUES (${taskId}, 0, ${companyId}, 'Pagamento', 'h0', 'text', '1', NULL),
           (${taskId}, 1, ${companyId}, 'Integração Entregue', 'h1', 'text', '1', ${commentId})`);
}

async function columnsInOrder(): Promise<string[]> {
  const result = await db.execute<{ attname: string }>(sql`
    SELECT attname FROM pg_attribute
    WHERE attrelid = 'task_search_chunks'::regclass AND attnum > 0 AND NOT attisdropped
    ORDER BY attnum`);
  return result.rows.map((row) => row.attname);
}

async function indexesOfPassages(): Promise<string[]> {
  const result = await db.execute<{ indexname: string }>(sql`
    SELECT indexname FROM pg_indexes WHERE tablename = 'task_search_chunks' ORDER BY indexname`);
  return result.rows.map((row) => row.indexname);
}

test('a new database with pgvector has embedding right after model_version', async ({ skip }) => {
  if (!hasVector) skip('the test server has no pgvector');

  expect(await columnsInOrder()).toEqual([
    'task_id',
    'chunk_number',
    'company_id',
    'content',
    'content_hash',
    'content_search',
    'model_name',
    'model_version',
    'embedding',
    'comment_id',
    'content_folded',
  ]);
});

test('pgvector installed after the passages puts embedding after model_version and keeps every passage', async ({
  skip,
}) => {
  if (!hasVector) skip('the test server has no pgvector');
  await passagesWithoutVectors();

  await db.execute(sql`SELECT rr_enable_task_vectors()`);

  expect((await columnsInOrder()).slice(7)).toEqual([
    'model_version',
    'embedding',
    'comment_id',
    'content_folded',
  ]);
  const passages = await db.execute(sql`
    SELECT chunk_number, comment_id, content_folded FROM task_search_chunks ORDER BY chunk_number`);
  expect(passages.rows).toEqual([
    { chunk_number: 0, comment_id: null, content_folded: 'pagamento' },
    { chunk_number: 1, comment_id: commentId, content_folded: 'integracao entregue' },
  ]);
  expect(await indexesOfPassages()).toEqual([
    'task_search_chunks_comment_idx',
    'task_search_chunks_folded_trigram',
    'task_search_chunks_pkey',
    'task_search_company_idx',
    'task_search_embedding_hnsw',
  ]);
  // The foreign key came back: deleting the comment still takes its passage with it.
  await db.delete(taskComments).where(eq(taskComments.id, commentId));
  const left = await db.execute(sql`SELECT chunk_number FROM task_search_chunks`);
  expect(left.rows).toEqual([{ chunk_number: 0 }]);
});

test('running it again where embedding is already in place changes nothing', async ({ skip }) => {
  if (!hasVector) skip('the test server has no pgvector');
  const before = await columnsInOrder();

  await db.execute(sql`SELECT rr_enable_task_vectors()`);

  expect(await columnsInOrder()).toEqual(before);
});
