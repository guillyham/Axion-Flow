// Migration 0023 (the global search's FULLTEXT indexes) against a database at 0021 that already
// holds a task: both indexes are created, a word made of English stopword pieces ("pix") is found,
// and running the migration again, as after a stop halfway, changes nothing.
// Raw SQL is the allowed exception here: it builds the old database.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE_SEARCH = '0021_task_estimates';

let db: Db;
let drop: () => Promise<void>;

async function searchIndexes(): Promise<string[]> {
  const rows = await queryRows<{ name: string }>(
    db,
    sql`SELECT DISTINCT index_name AS name FROM information_schema.statistics
        WHERE table_schema = DATABASE() AND table_name = 'tasks' AND index_type = 'FULLTEXT'
        ORDER BY name`,
  );
  return rows.map((row) => row.name);
}

async function titlesMatching(query: string): Promise<string[]> {
  const rows = await queryRows<{ title: string }>(
    db,
    sql`SELECT title FROM tasks WHERE MATCH(title) AGAINST (${query} IN BOOLEAN MODE)`,
  );
  return rows.map((row) => row.title);
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE_SEARCH));
  const companyId = newId();
  const boardId = newId();
  const stageId = newId();
  await db.execute(
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${companyId}, 'Empresa', 'America/Sao_Paulo', NOW(3), NOW(3))`,
  );
  await db.execute(
    sql`INSERT INTO boards (id, company_id, name, created_at, updated_at)
        VALUES (${boardId}, ${companyId}, 'Sprint 161', NOW(3), NOW(3))`,
  );
  await db.execute(
    sql`INSERT INTO board_stages (id, company_id, board_id, name, position, created_at, updated_at)
        VALUES (${stageId}, ${companyId}, ${boardId}, 'Backlog', 'a0', NOW(3), NOW(3))`,
  );
  await db.execute(
    sql`INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, position, created_at, updated_at)
        VALUES (${newId()}, ${companyId}, 58877, 'Integração Pix', ${boardId}, ${stageId}, 'a0', NOW(3), NOW(3))`,
  );
  await runMigrations(db);
}, 300_000);

afterAll(async () => {
  await drop?.();
});

test('creates the title and description search indexes', async () => {
  expect(await searchIndexes()).toEqual(['tasks_description_search', 'tasks_title_search']);
});

test('finds a word made only of pieces that are English stopwords, ignoring accents', async () => {
  expect(await titlesMatching('+"pix"')).toEqual(['Integração Pix']);
  expect(await titlesMatching('+"integracao"')).toEqual(['Integração Pix']);
});

test('running the migration again changes nothing', async () => {
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);
  await runMigrations(db);
  expect(await searchIndexes()).toEqual(['tasks_description_search', 'tasks_title_search']);
  expect(await titlesMatching('+"pix"')).toEqual(['Integração Pix']);
});
