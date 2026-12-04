// Migration 0025 (when a task entered its stage) against a populated database at 0024, as a real
// installation meets it: a task delivered by a move takes the time of that move, one that never
// moved (created there, or imported already delivered) takes its creation time. Raw inserts are
// the allowed exception to "every write goes through a command": they build the old database.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE = '0024_time_entries';

let db: Db;
let drop: () => Promise<void>;

const ids = {
  company: newId(),
  board: newId(),
  backlog: newId(),
  done: newId(),
  movedTask: newId(),
  importedTask: newId(),
  movedBackTask: newId(),
};

const created = '2026-10-01 12:00:00.000';
const delivered = '2026-11-20 17:30:00.000';
const reopened = '2026-11-21 09:00:00.000';

function movedEvent(taskId: string, fromStageId: string, toStageId: string, at: string) {
  const payload = JSON.stringify({ fromStageId, toStageId, fromPosition: 'a0', toPosition: 'a1' });
  return sql`INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id, payload, occurred_at)
    VALUES (${newId()}, ${ids.company}, 'task.moved', 'task', ${taskId}, 'system', 'test', ${payload}, ${at})`;
}

function task(id: string, number: number, stageId: string, position: string) {
  return sql`INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, position, created_at, updated_at)
    VALUES (${id}, ${ids.company}, ${number}, 'Tarefa', ${ids.board}, ${stageId}, ${position}, ${created}, ${created})`;
}

async function populateOldSchema(): Promise<void> {
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${created}, ${created})`,
    sql`INSERT INTO boards (id, company_id, name, created_at, updated_at)
        VALUES (${ids.board}, ${ids.company}, 'Produto', ${created}, ${created})`,
    sql`INSERT INTO board_stages (id, company_id, board_id, name, position, is_fixed, created_at, updated_at)
        VALUES (${ids.backlog}, ${ids.company}, ${ids.board}, 'Backlog', 'a0', true, ${created}, ${created})`,
    sql`INSERT INTO board_stages (id, company_id, board_id, name, position, time_behaviour, created_at, updated_at)
        VALUES (${ids.done}, ${ids.company}, ${ids.board}, 'Entregue', 'a1', 'done', ${created}, ${created})`,
    task(ids.movedTask, 1, ids.done, 'a0'),
    task(ids.importedTask, 2, ids.done, 'a1'),
    task(ids.movedBackTask, 3, ids.backlog, 'a0'),
    movedEvent(ids.movedTask, ids.backlog, ids.done, delivered),
    // Delivered, then back to the Backlog: it entered the Backlog when it was reopened.
    movedEvent(ids.movedBackTask, ids.backlog, ids.done, delivered),
    movedEvent(ids.movedBackTask, ids.done, ids.backlog, reopened),
  ];
  for (const statement of statements) await db.execute(statement);
}

async function enteredAt(taskId: string): Promise<string> {
  const [row] = await queryRows<{ at: string }>(
    db,
    sql`SELECT DATE_FORMAT(entered_stage_at, '%Y-%m-%d %H:%i:%s.%f') AS at FROM tasks WHERE id = ${taskId}`,
  );
  return row!.at.slice(0, 23);
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE));
  await populateOldSchema();
  await runMigrations(db);
});

afterAll(async () => {
  await drop();
});

test('a task delivered by a move entered its done stage when it moved there', async () => {
  expect(await enteredAt(ids.movedTask)).toBe(delivered);
});

test('a task that never moved entered its stage when it was created', async () => {
  expect(await enteredAt(ids.importedTask)).toBe(created);
});

test('a task moved back out of a done stage entered its stage on the last move into it', async () => {
  expect(await enteredAt(ids.movedBackTask)).toBe(reopened);
});

test('the migration can run again without changing anything', async () => {
  const before = await enteredAt(ids.movedTask);
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);
  await runMigrations(db);
  expect(await enteredAt(ids.movedTask)).toBe(before);
});
