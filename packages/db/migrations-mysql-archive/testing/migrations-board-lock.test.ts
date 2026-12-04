// Regression: migration 0022 (board and team lock) added its columns with plain ALTERs, so running
// it again after a stop halfway failed with "Duplicate column name 'is_locked'". Like 0017 to 0021,
// it must be safe to run again: the columns stay, once, and the views still read them.
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

let db: Db;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration('0022_board_lock'));
});

afterAll(async () => {
  await drop?.();
});

test('running the board-lock migration again changes nothing', async () => {
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);

  await runMigrations(db);

  const columns = await queryRows<{ table_name: string }>(
    db,
    sql`SELECT TABLE_NAME AS table_name FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'is_locked'
          AND TABLE_NAME IN ('boards', 'teams') ORDER BY TABLE_NAME`,
  );
  expect(columns.map((column) => column.table_name)).toEqual(['boards', 'teams']);
  await expect(db.execute(sql`SELECT is_locked FROM report_teams`)).resolves.toBeDefined();
});
