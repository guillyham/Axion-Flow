// Migration 0040 (column rules) against a populated database at the schema before it, as a real
// installation would meet it: the new tables take a rule ("Entregue exige anexo .sql" for one
// type), `report_column_rules` lists it by name, `report_column_rule_bypasses` counts a task moved
// in without the file, no profile gains the new switch as a row (Administrador has every switch
// without rows), and running the migration again changes nothing.
// Raw inserts are the allowed exception to "every write goes through a command": they build the
// old database and stand in for rows the commands would write.
import { eventPayloads, newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE_COLUMN_RULES = '0039_email_settings';

let db: Db;
let drop: () => Promise<void>;

const ids = {
  company: newId(),
  memberProfile: newId(),
  adminProfile: newId(),
  ana: newId(),
  board: newId(),
  backlog: newId(),
  delivered: newId(),
  databaseType: newId(),
  task: newId(),
  rule: newId(),
  bypass: newId(),
};

async function populateOldSchema(): Promise<void> {
  const now = sql.raw(`'2026-11-01 09:00:00.000'`);
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${now}, ${now})`,
    sql`INSERT INTO permission_profiles (id, company_id, name, built_in_role, created_at, updated_at)
        VALUES (${ids.adminProfile}, ${ids.company}, 'Administrador (P.O.)', 'admin', ${now}, ${now}),
               (${ids.memberProfile}, ${ids.company}, 'Membro', 'member', ${now}, ${now})`,
    sql`INSERT INTO permission_profile_grants (company_id, profile_id, permission_key, created_at)
        VALUES (${ids.company}, ${ids.memberProfile}, 'tasks.reopen', ${now})`,
    sql`INSERT INTO users (id, company_id, username, name, role, profile_id, is_active, locale, created_at, updated_at)
        VALUES (${ids.ana}, ${ids.company}, 'ana', 'Ana Souza', 'admin', ${ids.adminProfile}, true, 'pt-BR', ${now}, ${now})`,
    sql`INSERT INTO boards (id, company_id, name, created_at, updated_at)
        VALUES (${ids.board}, ${ids.company}, 'Sprint 161', ${now}, ${now})`,
    sql`INSERT INTO board_stages (id, company_id, board_id, name, position, is_fixed, time_behaviour, is_aborted, created_at, updated_at)
        VALUES (${ids.backlog}, ${ids.company}, ${ids.board}, 'Backlog', 'a0', true, 'not_counting', false, ${now}, ${now}),
               (${ids.delivered}, ${ids.company}, ${ids.board}, 'Entregue', 'a1', false, 'done', false, ${now}, ${now})`,
    sql`INSERT INTO task_types (id, company_id, name, created_at, updated_at)
        VALUES (${ids.databaseType}, ${ids.company}, 'Banco de dados', ${now}, ${now})`,
    sql`INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, position, type_id, created_at, updated_at)
        VALUES (${ids.task}, ${ids.company}, 7, 'Migrar a tabela', ${ids.board}, ${ids.delivered}, 'a0', ${ids.databaseType}, ${now}, ${now})`,
  ];
  for (const statement of statements) await db.execute(statement);
}

/** What the commands write once the migration is in: the rule, and a delivery without the file. */
async function addRuleAndBypass(): Promise<void> {
  const created = sql.raw(`'2026-11-20 12:00:00.000'`);
  await db.execute(
    sql`INSERT INTO board_column_rules (id, company_id, board_id, stage_id, requirement, is_for_every_task_type, created_at, updated_at)
        VALUES (${ids.rule}, ${ids.company}, ${ids.board}, ${ids.delivered}, 'attachment_extension', false, ${created}, ${created})`,
  );
  await db.execute(
    sql`INSERT INTO required_attachment_extensions (rule_id, extension)
        VALUES (${ids.rule}, '.sql'), (${ids.rule}, '.zip')`,
  );
  await db.execute(
    sql`INSERT INTO board_column_rule_task_types (rule_id, task_type_id)
        VALUES (${ids.rule}, ${ids.databaseType})`,
  );
  const payload = eventPayloads['task.column_rules_bypassed'].parse({
    stageId: ids.delivered,
    rules: [
      {
        ruleId: ids.rule,
        requirement: { kind: 'attachment_extension', extensions: ['.sql', '.zip'] },
      },
    ],
  });
  await db.execute(
    sql`INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id, payload, occurred_at)
        VALUES (${ids.bypass}, ${ids.company}, 'task.column_rules_bypassed', 'task', ${ids.task},
                'user', ${ids.ana}, ${JSON.stringify(payload)}, '2026-11-21 13:30:00.000')`,
  );
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE_COLUMN_RULES));
  await populateOldSchema();
  await runMigrations(db);
  await addRuleAndBypass();
});

afterAll(async () => {
  await drop?.();
});

test('report_column_rules lists the rule with its column, extensions and types by name', async () => {
  const rows = await queryRows<Record<string, unknown>>(
    db,
    sql`SELECT board, stage, requirement, extensions, task_types, rule_id FROM report_column_rules`,
  );

  expect(rows).toEqual([
    {
      board: 'Sprint 161',
      stage: 'Entregue',
      requirement: 'Anexo com extensão',
      extensions: '.sql, .zip',
      task_types: 'Banco de dados',
      rule_id: ids.rule,
    },
  ]);
});

test('report_column_rule_bypasses has one row per rule a task was moved past, with who and when', async () => {
  const rows = await queryRows<Record<string, unknown>>(
    db,
    sql`SELECT task_number, task_title, task_type, board, stage, is_delivery, missing, moved_by,
               DATE_FORMAT(moved_at, '%Y-%m-%d %H:%i') AS moved_at, rule_id, moved_by_user_id
          FROM report_column_rule_bypasses`,
  );

  expect(rows).toEqual([
    {
      task_number: 7,
      task_title: 'Migrar a tabela',
      task_type: 'Banco de dados',
      board: 'Sprint 161',
      stage: 'Entregue',
      is_delivery: 'Sim',
      missing: 'Anexo .sql, .zip',
      moved_by: 'Ana Souza',
      // 13:30 UTC is 10:30 in São Paulo.
      moved_at: '2026-11-21 10:30',
      rule_id: ids.rule,
      moved_by_user_id: ids.ana,
    },
  ]);
});

test('no profile gets the new switch as a row: only Administrador has it, through having all', async () => {
  const grants = await queryRows<{ permission_key: string }>(
    db,
    sql`SELECT permission_key FROM permission_profile_grants
         WHERE permission_key = 'tasks.move_without_requirements'`,
  );

  expect(grants).toEqual([]);
});

test('deleting the column takes its rules, extensions and types with it', async () => {
  const other = newId();
  const stage = newId();
  const now = sql.raw(`'2026-11-22 09:00:00.000'`);
  await db.execute(
    sql`INSERT INTO board_stages (id, company_id, board_id, name, position, is_fixed, time_behaviour, is_aborted, created_at, updated_at)
        VALUES (${stage}, ${ids.company}, ${ids.board}, 'Revisão', 'a0V', false, 'not_counting', false, ${now}, ${now})`,
  );
  await db.execute(
    sql`INSERT INTO board_column_rules (id, company_id, board_id, stage_id, requirement, is_for_every_task_type, created_at, updated_at)
        VALUES (${other}, ${ids.company}, ${ids.board}, ${stage}, 'attachment_extension', true, ${now}, ${now})`,
  );
  await db.execute(
    sql`INSERT INTO required_attachment_extensions (rule_id, extension) VALUES (${other}, '.pdf')`,
  );

  await db.execute(sql`DELETE FROM board_stages WHERE id = ${stage}`);

  const left = await queryRows<{ count: number }>(
    db,
    sql`SELECT COUNT(*) AS count FROM required_attachment_extensions WHERE rule_id = ${other}`,
  );
  expect(Number(left[0]!.count)).toBe(0);
});

test('running the migration again changes nothing', async () => {
  const before = await queryRows(db, sql`SELECT * FROM report_column_rules`);
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);

  await runMigrations(db);

  expect(await queryRows(db, sql`SELECT * FROM report_column_rules`)).toEqual(before);
});
