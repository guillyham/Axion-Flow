// Regression: a database that already had the search indexes (0023) lost "pix" when 0025 made
// `tasks.entered_stage_at` NOT NULL. That ALTER rebuilds `tasks`, and the rebuild built the
// FULLTEXT indexes again with MySQL's default English stopwords on, which drop every two-letter
// piece holding "i" or "a". Each later migration that rebuilds `tasks` must turn stopwords off.
// Raw SQL is the allowed exception here: it builds the old database.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const SEARCH_MIGRATION = '0023_task_search';

let db: Db;
let drop: () => Promise<void>;

async function titlesMatching(query: string): Promise<string[]> {
  const rows = await queryRows<{ title: string }>(
    db,
    sql`SELECT title FROM tasks WHERE MATCH(title) AGAINST (${query} IN BOOLEAN MODE)`,
  );
  return rows.map((row) => row.title);
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(SEARCH_MIGRATION));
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
}, 300_000);

afterAll(async () => {
  await drop?.();
});

test('the migrations after the search, run later on their own, keep "pix" finding its task', async () => {
  expect(await titlesMatching('+"pix"')).toEqual(['Integração Pix']);

  await runMigrations(db);

  expect(await titlesMatching('+"pix"')).toEqual(['Integração Pix']);
}, 300_000);
