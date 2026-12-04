// Regression: databases that ran 0025 before it switched stopwords off (the dev database did)
// kept search indexes rebuilt with MySQL's English stopwords, so "pix" no longer found
// "Integração Pix". 0027 rebuilds both search indexes with stopwords off. This test breaks the
// indexes the way the old 0025 did, then runs the migrations after it.
// Raw SQL is the allowed exception here: it builds the old database.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE_REPAIR = '0026_error_registry';

let db: Db;
let drop: () => Promise<void>;

async function titlesMatching(query: string): Promise<string[]> {
  const rows = await queryRows<{ title: string }>(
    db,
    sql`SELECT title FROM tasks WHERE MATCH(title) AGAINST (${query} IN BOOLEAN MODE)`,
  );
  return rows.map((row) => row.title);
}

async function addTask(): Promise<void> {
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
    sql`INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, position, entered_stage_at, created_at, updated_at)
        VALUES (${newId()}, ${companyId}, 58877, 'Integração Pix', ${boardId}, ${stageId}, 'a0', NOW(3), NOW(3), NOW(3))`,
  );
}

// What the old 0025 did by accident: the tasks table rebuilt with stopwords on.
async function rebuildTasksWithStopwordsOn(): Promise<void> {
  await db.execute(sql`SET SESSION innodb_ft_enable_stopword = ON`);
  await db.execute(sql`ALTER TABLE tasks ENGINE = InnoDB`);
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE_REPAIR));
  await addTask();
  await rebuildTasksWithStopwordsOn();
}, 300_000);

afterAll(async () => {
  await drop?.();
});

test('a database whose search lost "pix" in the old 0025 finds it again after the repair', async () => {
  expect(await titlesMatching('+"pix"')).toEqual([]);

  await runMigrations(db);

  expect(await titlesMatching('+"pix"')).toEqual(['Integração Pix']);
}, 300_000);
