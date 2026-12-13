// Regression (2026-12-13): with pgvector, task_search_chunks.embedding came last in a database
// built from the baseline (production among them) but before comment_id in an old development
// database that finished the retired chain; nothing in CI has pgvector, so nobody saw it.
// Migration 0024 makes rr_enable_task_vectors() move embedding to the end there, keeping every
// vector, and change nothing where it is already last: production's largest search table must
// never be rewritten for it. baseline-equals-retired-chain.regression.test.ts compares the two
// schemas; this covers the passages. Needs a test server with pgvector (RR_TEST_POSTGRES_URL);
// skipped on one without it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { newId } from '@rr/shared';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Db } from './client.js';
import { migrationsFolder } from './migrate.js';
import { boardStages, boards, companies, taskComments, tasks, users } from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

/** The baseline's order, with pgvector: embedding last. */
const BASELINE_COLUMNS = [
  'task_id',
  'chunk_number',
  'company_id',
  'content',
  'content_hash',
  'content_search',
  'model_name',
  'model_version',
  'comment_id',
  'content_folded',
  'embedding',
];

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

/** A 384-dimensional vector of its own for each passage. */
function vectorFor(passage: number): string {
  return JSON.stringify(Array.from({ length: 384 }, (_, index) => ((index + passage) % 7) / 7));
}

/** The title's passage and the comment's, each with its vector. */
async function passagesWithVectors() {
  await db.execute(sql`
    INSERT INTO task_search_chunks (task_id, chunk_number, company_id, content, content_hash, model_name, model_version, comment_id, embedding)
    VALUES (${taskId}, 0, ${companyId}, 'Pagamento', 'h0', 'm', 'v', NULL, ${vectorFor(0)}::vector),
           (${taskId}, 1, ${companyId}, 'Entregue', 'h1', 'm', 'v', ${commentId}, ${vectorFor(1)}::vector)`);
}

/**
 * The columns as the retired chain left them: embedding (0002) before comment_id and
 * content_folded (0005), which come back with the same foreign key and indexes.
 */
async function columnsAsTheRetiredChainLeftThem() {
  await db.execute(sql`ALTER TABLE task_search_chunks DROP COLUMN comment_id`);
  await db.execute(sql`ALTER TABLE task_search_chunks DROP COLUMN content_folded`);
  await db.execute(sql`
    ALTER TABLE task_search_chunks ADD COLUMN comment_id char(26) COLLATE "C"
      CONSTRAINT task_search_chunks_comment_id_task_comments_id_fk REFERENCES task_comments(id) ON DELETE CASCADE`);
  await db.execute(sql`
    CREATE INDEX task_search_chunks_comment_idx ON task_search_chunks(comment_id) WHERE comment_id IS NOT NULL`);
  await db.execute(sql`
    ALTER TABLE task_search_chunks ADD COLUMN content_folded text COLLATE "C" GENERATED ALWAYS AS (rr_fold(content)) STORED`);
  await db.execute(sql`
    CREATE INDEX task_search_chunks_folded_trigram ON task_search_chunks USING gin(content_folded gin_trgm_ops)`);
}

/** Runs the migration's own statements, as the migrator does. */
async function runMigration0024() {
  const file = join(migrationsFolder, '0024_task_search_embedding_position.sql');
  for (const statement of readFileSync(file, 'utf8').split('--> statement-breakpoint'))
    await db.execute(sql.raw(statement));
}

async function columnsInOrder(): Promise<string[]> {
  const result = await db.execute<{ attname: string }>(sql`
    SELECT attname FROM pg_attribute
    WHERE attrelid = 'task_search_chunks'::regclass AND attnum > 0 AND NOT attisdropped
    ORDER BY attnum`);
  return result.rows.map((row) => row.attname);
}

/** The storage file of the table and of each of its indexes: a rewrite gives a new one. */
async function storageFiles(): Promise<Record<string, string>> {
  const result = await db.execute<{ relname: string; relfilenode: string }>(sql`
    SELECT relname, relfilenode::text FROM pg_class
    WHERE oid = 'task_search_chunks'::regclass
       OR oid IN (SELECT indexrelid FROM pg_index WHERE indrelid = 'task_search_chunks'::regclass)`);
  return Object.fromEntries(result.rows.map((row) => [row.relname, row.relfilenode]));
}

async function passages() {
  const result = await db.execute(sql`
    SELECT chunk_number, comment_id, content_folded, embedding::text AS embedding
    FROM task_search_chunks ORDER BY chunk_number`);
  return result.rows;
}

test('a new database with pgvector has embedding last', async ({ skip }) => {
  if (!hasVector) skip('the test server has no pgvector');

  expect(await columnsInOrder()).toEqual(BASELINE_COLUMNS);
});

test('where embedding is already last, migration 0024 rewrites neither the passages nor an index', async ({
  skip,
}) => {
  if (!hasVector) skip('the test server has no pgvector');
  await passagesWithVectors();
  const filesBefore = await storageFiles();
  const passagesBefore = await passages();

  await runMigration0024();
  await db.execute(sql`SELECT rr_enable_task_vectors()`);

  expect(Object.keys(filesBefore)).toHaveLength(6);
  expect(await storageFiles()).toEqual(filesBefore);
  expect(await columnsInOrder()).toEqual(BASELINE_COLUMNS);
  expect(await passages()).toEqual(passagesBefore);
});

test('a database that finished the retired chain gets embedding last and keeps every vector', async ({
  skip,
}) => {
  if (!hasVector) skip('the test server has no pgvector');
  await columnsAsTheRetiredChainLeftThem();
  await passagesWithVectors();
  expect((await columnsInOrder()).slice(7, 9)).toEqual(['model_version', 'embedding']);
  const passagesBefore = await passages();

  await runMigration0024();

  expect(await columnsInOrder()).toEqual(BASELINE_COLUMNS);
  expect(passagesBefore).toMatchObject([
    { chunk_number: 0, comment_id: null, content_folded: 'pagamento' },
    { chunk_number: 1, comment_id: commentId, content_folded: 'entregue' },
  ]);
  expect(await passages()).toEqual(passagesBefore);
  const index = await db.execute<{ indexdef: string }>(sql`
    SELECT indexdef FROM pg_indexes WHERE indexname = 'task_search_embedding_hnsw'`);
  expect(index.rows[0]!.indexdef).toMatch(/USING hnsw \(embedding vector_cosine_ops\)/);
  // The comment's foreign key is untouched: deleting the comment still takes its passage.
  await db.delete(taskComments).where(eq(taskComments.id, commentId));
  const left = await db.execute(sql`SELECT chunk_number FROM task_search_chunks`);
  expect(left.rows).toEqual([{ chunk_number: 0 }]);
});
