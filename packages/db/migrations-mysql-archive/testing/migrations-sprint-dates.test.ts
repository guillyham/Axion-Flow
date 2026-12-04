// Migration 0036 (sprint dates and Runrun.it's dates) against a populated database at 0035, as a
// real installation meets it: the boards and tasks already there keep everything and get empty
// new columns, the report views show them, and running the migration again changes nothing. Raw
// SQL is the allowed exception to "every write goes through a command": it builds the old
// database and stands in for what the app and the importer write later.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE = '0035_task_reopenings';

let db: Db;
let drop: () => Promise<void>;

const ids = {
  company: newId(),
  board: newId(),
  backlog: newId(),
  done: newId(),
  importedTask: newId(),
};

const created = '2026-10-01 12:00:00.000';

async function populateOldSchema(): Promise<void> {
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${created}, ${created})`,
    sql`INSERT INTO boards (id, company_id, name, created_at, updated_at)
        VALUES (${ids.board}, ${ids.company}, 'Sprint 161', ${created}, ${created})`,
    sql`INSERT INTO board_stages (id, company_id, board_id, name, position, is_fixed, created_at, updated_at)
        VALUES (${ids.backlog}, ${ids.company}, ${ids.board}, 'Backlog', 'a0', true, ${created}, ${created})`,
    sql`INSERT INTO board_stages (id, company_id, board_id, name, position, time_behaviour, created_at, updated_at)
        VALUES (${ids.done}, ${ids.company}, ${ids.board}, 'Entregue', 'a1', 'done', ${created}, ${created})`,
    // Imported already delivered: no move, so report_tasks had no delivery date for it.
    sql`INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, position, created_at, updated_at)
        VALUES (${ids.importedTask}, ${ids.company}, 58790, 'Criar scripts de teste', ${ids.board},
                ${ids.done}, 'a0', ${created}, ${created})`,
  ];
  for (const statement of statements) await db.execute(statement);
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE));
  await populateOldSchema();
  await runMigrations(db);
});

afterAll(async () => {
  await drop();
});

test('boards already there have no sprint dates, and report_boards shows them empty', async () => {
  const [board] = await queryRows<{
    sprint_starts_on: string | null;
    sprint_ends_on: string | null;
  }>(
    db,
    sql`SELECT sprint_starts_on, sprint_ends_on FROM report_boards WHERE board_id = ${ids.board}`,
  );

  expect(board).toEqual({ sprint_starts_on: null, sprint_ends_on: null });
});

test('report_boards shows the sprint dates once they are set', async () => {
  await db.execute(
    sql`UPDATE boards SET sprint_starts_on = '2026-11-03', sprint_ends_on = '2026-11-14'
        WHERE id = ${ids.board}`,
  );

  const [board] = await queryRows<{ starts: string; ends: string }>(
    db,
    sql`SELECT DATE_FORMAT(sprint_starts_on, '%Y-%m-%d') AS starts,
               DATE_FORMAT(sprint_ends_on, '%Y-%m-%d') AS ends
        FROM report_boards WHERE board_id = ${ids.board}`,
  );

  expect(board).toEqual({ starts: '2026-11-03', ends: '2026-11-14' });
});

test("report_tasks dates an imported delivered task from Runrun.it's close and start, in the company's time", async () => {
  await db.execute(
    sql`UPDATE tasks SET runrunit_started_at = '2026-10-02 11:00:00.000',
                         runrunit_closed_at = '2026-10-20 13:23:31.000'
        WHERE id = ${ids.importedTask}`,
  );

  const [task] = await queryRows<{ started: string; delivered: string }>(
    db,
    sql`SELECT DATE_FORMAT(runrunit_started_at, '%Y-%m-%d %H:%i') AS started,
               DATE_FORMAT(delivered_at, '%Y-%m-%d %H:%i') AS delivered
        FROM report_tasks WHERE task_id = ${ids.importedTask}`,
  );

  expect(task).toEqual({ started: '2026-10-02 08:00', delivered: '2026-10-20 10:23' });
});

test('report_tasks keeps what 0035 gave it (reopen_count) and report_task_history its reopen reason', async () => {
  const [task] = await queryRows<{ reopenCount: number }>(
    db,
    sql`SELECT reopen_count AS reopenCount FROM report_tasks WHERE task_id = ${ids.importedTask}`,
  );
  const [view] = await queryRows<{ definition: string }>(
    db,
    sql`SELECT VIEW_DEFINITION AS definition FROM information_schema.VIEWS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'report_task_history'`,
  );

  expect(Number(task?.reopenCount)).toBe(0);
  expect(view?.definition).toContain('Motivo da reabertura');
});

test('running the migration again changes nothing', async () => {
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);

  await runMigrations(db);

  const columns = await queryRows<{ name: string }>(
    db,
    sql`SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) AS name FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('boards', 'tasks')
          AND COLUMN_NAME IN ('sprint_starts_on', 'sprint_ends_on', 'runrunit_started_at', 'runrunit_closed_at')
        ORDER BY name`,
  );
  expect(columns.map((column) => column.name)).toEqual([
    'boards.sprint_ends_on',
    'boards.sprint_starts_on',
    'tasks.runrunit_closed_at',
    'tasks.runrunit_started_at',
  ]);
  await expect(db.execute(sql`SELECT * FROM report_task_history LIMIT 1`)).resolves.toBeDefined();
});
