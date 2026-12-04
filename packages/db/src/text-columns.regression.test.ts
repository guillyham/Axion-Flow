// Every human text column compares without case/accents; ids and position/search keys deliberately
// use C.
import { asc, eq, sql } from 'drizzle-orm';
import { newId } from '@rr/shared';
import { createTestDb } from './testing.js';
import { queryRows, isDuplicateEntryError, type Db } from './client.js';
import { companies, tags } from './schema/index.js';
import { foldedLike } from './text-search.js';
let db: Db;
let drop: () => Promise<void>;
beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});
afterAll(async () => {
  await drop();
});
const byteColumns = new Set([
  'board_stages.position',
  'tasks.position',
  'tasks.title_folded',
  'tasks.description_folded',
  // Derived passages/model fingerprints are byte keys, never human-name comparisons.
  'task_search_chunks.content',
  'task_search_chunks.content_hash',
  'task_search_chunks.content_folded',
  'task_search_chunks.model_name',
  'task_search_chunks.model_version',
  'task_search_state.index_version',
  'task_search_state.source_hash',
  'task_search_reindex.index_version',
  // Ids (migration 0012_ids_collate_c): every char(26) column holds a ULID; actor_id is the id of
  // the person or token that acted.
  'events.actor_id',
]);
const isByteColumn = (column: { name: string; type: string }) =>
  byteColumns.has(column.name) || column.type === 'character(26)';
test('all text columns use ICU accent/case folding except ids and explicit byte keys', async () => {
  const columns = await queryRows<{ name: string; type: string; collation: string }>(
    db,
    sql`
    SELECT c.relname || '.' || a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
      coll.collname AS collation
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_collation coll ON coll.oid=a.attcollation
    WHERE n.nspname='public' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
      AND c.relname <> '__drizzle_migrations'`,
  );
  expect(columns.length).toBeGreaterThan(20);
  expect(columns.filter((c) => c.collation !== (isByteColumn(c) ? 'C' : 'rr_ci'))).toEqual([]);
});
test('UTF8 emoji, equality, sorting, uniqueness and lookup preserve the text contract', async () => {
  const [echo] = await queryRows(
    db,
    sql`SELECT ${'Aprovado 👍🏽'}::text AS echoed,
    'geracao' COLLATE rr_ci = 'GERAÇÃO' COLLATE rr_ci AS equal`,
  );
  expect(echo).toEqual({ echoed: 'Aprovado 👍🏽', equal: true });
  const companyId = newId();
  await db.insert(companies).values({ id: companyId, name: 'Ação', timezone: 'UTC' });
  await db.insert(tags).values([
    { companyId, name: 'Árvore' },
    { companyId, name: 'Zebra' },
    { companyId, name: 'banana' },
  ]);
  await expect(db.insert(tags).values({ companyId, name: 'ARVORE' })).rejects.toSatisfy(
    isDuplicateEntryError,
  );
  const ordered = await db
    .select({ name: tags.name })
    .from(tags)
    .where(eq(tags.companyId, companyId))
    .orderBy(asc(tags.name));
  expect(ordered.map((r) => r.name)).toEqual(['Árvore', 'banana', 'Zebra']);
  const found = await db
    .select({ name: tags.name })
    .from(tags)
    .where(foldedLike(tags.name, '%arvore%'));
  expect(found).toEqual([{ name: 'Árvore' }]);
});
