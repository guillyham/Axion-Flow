// Migration 0017 on real data that breaks its new constraints, and stopped halfway then run
// again. MySQL commits DDL statement by statement, so a run that stops leaves part of 0017 done
// and nothing recorded; the next run starts at its first statement. Each test builds a database
// at 0016 with the bad rows a hand-edited installation could hold, stops 0017 at some point (or
// does not), runs the migrations to the end, and expects the same result. Raw SQL on purpose:
// it builds the old database.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { newId } from '@rr/shared';
import { sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { migrationsFolder, runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const now = sql`'2026-11-28 12:00:00.000'`;

const ids = {
  company: newId(),
  ana: newId(),
  bia: newId(),
  board: newId(),
  backlog: newId(),
  doing: newId(),
  type: newId(),
  otherType: newId(),
  numberZero: newId(),
  numberTen: newId(),
  softDeleted: newId(),
  serviceWithUser: newId(),
  personalWithoutUser: newId(),
  item: newId(),
  rule: newId(),
  file: newId(),
};

/** At 0016: rows the app never writes, each breaking one constraint 0017 adds. */
async function populateBadRows(db: Db): Promise<void> {
  const task = (id: string, number: number, position: string, deletedAt: SQL | null = null) =>
    sql`INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, position, deleted_at, created_at, updated_at)
        VALUES (${id}, ${ids.company}, ${number}, ${`Tarefa ${number}`}, ${ids.board}, ${ids.backlog},
          ${position}, ${deletedAt}, ${now}, ${now})`;
  const token = (id: string, kind: string, userId: string | null, hash: string) =>
    sql`INSERT INTO api_tokens (id, company_id, kind, user_id, name, token_hash, scopes, created_at, updated_at)
        VALUES (${id}, ${ids.company}, ${kind}, ${userId}, 'Integração', ${hash.repeat(64)}, '["tasks:read"]', ${now}, ${now})`;
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${now}, ${now})`,
    sql`INSERT INTO users (id, company_id, email, name, role, is_active, locale, created_at, updated_at)
        VALUES (${ids.ana}, ${ids.company}, 'ana@acme.test', 'Ana', 'admin', true, 'pt-BR', ${now}, ${now}),
               (${ids.bia}, ${ids.company}, 'bia@acme.test', 'Bia', 'member', true, 'pt-BR', ${now}, ${now})`,
    sql`INSERT INTO boards (id, company_id, name, created_at, updated_at)
        VALUES (${ids.board}, ${ids.company}, 'Produto', ${now}, ${now})`,
    // A stage marked aborted that is not a done stage.
    sql`INSERT INTO board_stages (id, company_id, board_id, name, position, is_fixed, time_behaviour, is_aborted, created_at, updated_at)
        VALUES (${ids.backlog}, ${ids.company}, ${ids.board}, 'Backlog', 'a0', true, 'not_counting', false, ${now}, ${now}),
               (${ids.doing}, ${ids.company}, ${ids.board}, 'Fazendo', 'a1', false, 'counting', true, ${now}, ${now})`,
    sql`INSERT INTO task_types (id, company_id, name, is_chainable, standard_effort_minutes, created_at, updated_at)
        VALUES (${ids.type}, ${ids.company}, 'Revisão', true, -30, ${now}, ${now}),
               (${ids.otherType}, ${ids.company}, 'Teste', true, 60, ${now}, ${now})`,
    // Task #0, #10 and a soft-deleted #12.
    task(ids.numberZero, 0, 'a0'),
    task(ids.numberTen, 10, 'a1'),
    task(ids.softDeleted, 12, 'a2', now),
    sql`INSERT INTO task_counters (company_id, last_number, created_at, updated_at)
        VALUES (${ids.company}, -1, ${now}, ${now})`,
    // Two people in the same place of #10's list, and one person in a place below 0 on #0.
    sql`INSERT INTO task_assignees (task_id, user_id, position, created_at)
        VALUES (${ids.numberTen}, ${ids.ana}, 0, ${now}), (${ids.numberTen}, ${ids.bia}, 0, ${now}),
               (${ids.numberZero}, ${ids.ana}, -2, ${now})`,
    token(ids.serviceWithUser, 'service', ids.ana, 'a'),
    token(ids.personalWithoutUser, 'personal', null, 'b'),
    // A chain item in round 0, place -1, with a maximum of 0 minutes.
    sql`INSERT INTO task_followups (id, company_id, task_id, round, position, type_id, max_duration_minutes, created_at)
        VALUES (${ids.item}, ${ids.company}, ${ids.numberTen}, 0, -1, ${ids.type}, 0, ${now})`,
    sql`INSERT INTO board_chain_rules (id, company_id, board_id, trigger_type_id, position, type_id, max_duration_minutes, created_at)
        VALUES (${ids.rule}, ${ids.company}, ${ids.board}, ${ids.otherType}, -3, ${ids.type}, -5, ${now})`,
    sql`INSERT INTO attachments (id, company_id, task_id, file_key, file_name, content_type, size_bytes, uploaded_by, created_at)
        VALUES (${ids.file}, ${ids.company}, ${ids.numberTen}, ${newId()}, 'a.txt', 'text/plain', -1, ${ids.ana}, ${now})`,
  ];
  for (const statement of statements) await db.execute(statement);
}

/** 0017's statements, as the migrator splits them. */
function statementsOf0017(): string[] {
  const text = readFileSync(join(migrationsFolder, '0017_integrity.sql'), 'utf8');
  return text.split('--> statement-breakpoint');
}

/** Runs the first `count` statements of 0017 the way the migrator would, then stops. */
async function stopAfter(db: Db, count: number): Promise<void> {
  await db.transaction(async (tx) => {
    for (const statement of statementsOf0017().slice(0, count))
      await tx.execute(sql.raw(statement));
  });
}

/** Where a run can stop: by the first statement that starts each step. */
function stopPoints(): Record<string, number> {
  const statements = statementsOf0017();
  const firstIndexOf = (text: string) => statements.findIndex((s) => s.includes(text));
  return {
    'after the purge': firstIndexOf('UPDATE `task_assignees` `a` JOIN'),
    'between two foreign keys': firstIndexOf('board_stages_board_id_boards_id_fk'),
    'after the tasks table':
      firstIndexOf('ALTER TABLE `tasks` ADD CONSTRAINT `tasks_number_check`') + 4,
    'at the last statement': statements.length - 1,
  };
}

async function expectFixedAndConstrained(db: Db): Promise<void> {
  const rows = <T>(query: SQL) => queryRows<T>(db, query);

  expect(await rows(sql`SELECT id, number FROM tasks ORDER BY number`)).toEqual([
    { id: ids.numberTen, number: 10 },
    // After every number used, #12 (deleted) included.
    { id: ids.numberZero, number: 13 },
  ]);
  expect(await rows(sql`SELECT number FROM deleted_tasks`)).toEqual([{ number: 12 }]);
  expect(await rows(sql`SELECT last_number FROM task_counters`)).toEqual([{ last_number: 13 }]);
  expect(
    await rows(
      sql`SELECT task_id, user_id, position FROM task_assignees ORDER BY task_id, position`,
    ),
  ).toEqual(
    [
      { task_id: ids.numberZero, user_id: ids.ana, position: 0 },
      // Ana and Bia shared place 0; numbered again in the order place, then person id.
      ...[ids.ana, ids.bia]
        .sort()
        .map((userId, position) => ({ task_id: ids.numberTen, user_id: userId, position })),
    ].sort((a, b) => a.task_id.localeCompare(b.task_id) || a.position - b.position),
  );
  expect(
    await rows(
      sql`SELECT id, kind, user_id, revoked_at IS NOT NULL AS is_revoked FROM api_tokens ORDER BY id`,
    ),
  ).toEqual(
    [
      { id: ids.serviceWithUser, kind: 'service', user_id: null, is_revoked: 0 },
      { id: ids.personalWithoutUser, kind: 'service', user_id: null, is_revoked: 1 },
    ].sort((a, b) => a.id.localeCompare(b.id)),
  );
  expect(
    await rows(sql`SELECT is_aborted, time_behaviour FROM board_stages WHERE id = ${ids.doing}`),
  ).toEqual([{ is_aborted: 0, time_behaviour: 'counting' }]);
  expect(await rows(sql`SELECT round, position, max_duration_minutes FROM task_followups`)).toEqual(
    [{ round: 1, position: 0, max_duration_minutes: null }],
  );
  expect(await rows(sql`SELECT position, max_duration_minutes FROM board_chain_rules`)).toEqual([
    { position: 0, max_duration_minutes: null },
  ]);
  expect(await rows(sql`SELECT standard_effort_minutes FROM task_types ORDER BY name`)).toEqual([
    { standard_effort_minutes: null },
    { standard_effort_minutes: 60 },
  ]);
  expect(await rows(sql`SELECT size_bytes FROM attachments`)).toEqual([{ size_bytes: 0 }]);

  // The constraints are in place: the same bad values are refused now.
  await expect(
    db.execute(sql`UPDATE task_assignees SET position = 0 WHERE task_id = ${ids.numberTen}`),
  ).rejects.toMatchObject({ cause: { code: 'ER_DUP_ENTRY' } });
  await expect(
    db.execute(sql`UPDATE tasks SET number = 0 WHERE id = ${ids.numberTen}`),
  ).rejects.toMatchObject({ cause: { code: 'ER_CHECK_CONSTRAINT_VIOLATED' } });
  const columns = await rows<{ name: string }>(
    sql`SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) AS name FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME IN ('deleted_at', 'task_id', 'created_from_task_number')
        ORDER BY name`,
  );
  expect(columns.map((column) => column.name)).toEqual(
    expect.arrayContaining([
      'deleted_tasks.deleted_at',
      'events.task_id',
      'tasks.created_from_task_number',
    ]),
  );
  expect(columns.map((column) => column.name)).not.toContain('tasks.deleted_at');
  const rules = await rows<{ name: string; rule: string }>(
    sql`SELECT CONSTRAINT_NAME AS name, DELETE_RULE AS rule FROM information_schema.REFERENTIAL_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'tasks_main_task_id_tasks_id_fk'`,
  );
  expect(rules).toEqual([{ name: 'tasks_main_task_id_tasks_id_fk', rule: 'SET NULL' }]);
}

async function migrateFrom0016(stopAt: number | null): Promise<{ db: Db; drop(): Promise<void> }> {
  const database = await databaseAtMigration('0016_board_favourites');
  await populateBadRows(database.db);
  if (stopAt !== null) await stopAfter(database.db, stopAt);
  await runMigrations(database.db);
  return database;
}

test('data the new constraints would refuse is fixed, and the constraints are added', async () => {
  const { db, drop } = await migrateFrom0016(null);
  try {
    await expectFixedAndConstrained(db);
  } finally {
    await drop();
  }
});

describe('a run that stopped halfway is run again to the same end', () => {
  for (const [where, count] of Object.entries(stopPoints())) {
    test(`stopped ${where} (statement ${count})`, async () => {
      expect(count).toBeGreaterThan(0);
      const { db, drop } = await migrateFrom0016(count);
      try {
        await expectFixedAndConstrained(db);
      } finally {
        await drop();
      }
    });
  }
});
