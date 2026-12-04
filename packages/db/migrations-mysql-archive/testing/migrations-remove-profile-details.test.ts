// Migration 0038 (Meu perfil without Cargo, Telefone, Data de nascimento and Na empresa desde)
// against a database at 0037 where someone already filled those in, as the dev database met it:
// the four columns go from `users` and the three columns from `report_people`, while the time
// zone, the photo and everything else stay. Running it again changes nothing.
// Also the regression of 0037's ALTER on `users`: it left MySQL's stored column details of the
// views that read `users` stale (`done_by` and `reopened_by` read as NOT NULL, though a LEFT JOIN
// gives them), so a migrated database differed from createTestDb()'s copy
// (testing.regression.test.ts). 0038 creates those views again.
// Raw inserts and updates are the allowed exception to "every write goes through a command": they
// build the old database and stand in for rows the commands would write.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE = '0037_my_profile';
const REMOVED_USER_COLUMNS = ['job_title', 'phone_number', 'birth_date', 'works_here_since'];
const REMOVED_REPORT_COLUMNS = ['job_title', 'works_here_since', 'birthday'];

let db: Db;
let drop: () => Promise<void>;

const ids = { company: newId(), profile: newId(), bia: newId() };

/** Bia, who filled in the whole of Meu perfil while 0037 offered it. */
async function populateOldSchema(): Promise<void> {
  const now = sql.raw(`'2026-11-29 09:00:00.000'`);
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${now}, ${now})`,
    sql`INSERT INTO permission_profiles (id, company_id, name, built_in_role, created_at, updated_at)
        VALUES (${ids.profile}, ${ids.company}, 'Membro', 'member', ${now}, ${now})`,
    sql`INSERT INTO users (id, company_id, username, name, role, profile_id, is_active, locale,
                           job_title, phone_number, birth_date, works_here_since, time_zone,
                           avatar_file_key, avatar_content_type, created_at, updated_at)
        VALUES (${ids.bia}, ${ids.company}, 'bia', 'Bia', 'member', ${ids.profile}, true, 'pt-BR',
                'Analista de Testes', '(11) 98765-4321', '1990-03-25', '2021-07-01',
                'America/Recife', ${newId()}, 'image/png', ${now}, ${now})`,
  ];
  for (const statement of statements) await db.execute(statement);
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE));
  await populateOldSchema();
  await runMigrations(db);
});

afterAll(async () => {
  await drop?.();
});

async function columnsOf(table: string): Promise<string[]> {
  const rows = await queryRows<{ name: string }>(
    db,
    sql`SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${table}`,
  );
  return rows.map((row) => row.name);
}

async function biaInReport(): Promise<Record<string, unknown>> {
  const rows = await queryRows<Record<string, unknown>>(
    db,
    sql`SELECT * FROM report_people WHERE name = 'Bia'`,
  );
  return rows[0]!;
}

test('users no longer has the job title, phone number, birth date or month joined', async () => {
  const columns = await columnsOf('users');

  for (const removed of REMOVED_USER_COLUMNS) expect(columns).not.toContain(removed);
  expect(columns).toEqual(expect.arrayContaining(['time_zone', 'avatar_file_key']));
});

test('report_people drops those columns and keeps the time zone, the photo and the rest', async () => {
  const bia = await biaInReport();

  for (const removed of REMOVED_REPORT_COLUMNS) expect(Object.keys(bia)).not.toContain(removed);
  expect(bia).toMatchObject({
    name: 'Bia',
    username: 'bia',
    role: 'Membro',
    language: 'pt-BR',
    time_zone: 'America/Recife',
    has_photo: 'Sim',
    company_name: 'Acme',
  });
});

test('the views that read users say their LEFT JOIN columns can be empty, as a new view does', async () => {
  const rows = await queryRows<{ view: string; column: string; isNullable: string }>(
    db,
    sql`SELECT TABLE_NAME AS view, COLUMN_NAME AS \`column\`, IS_NULLABLE AS isNullable
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND ((TABLE_NAME = 'report_task_history' AND COLUMN_NAME = 'done_by')
            OR (TABLE_NAME = 'report_task_reopenings' AND COLUMN_NAME = 'reopened_by'))
        ORDER BY TABLE_NAME`,
  );

  expect(rows).toEqual([
    { view: 'report_task_history', column: 'done_by', isNullable: 'YES' },
    { view: 'report_task_reopenings', column: 'reopened_by', isNullable: 'YES' },
  ]);
});

test('running the migration again changes nothing', async () => {
  const before = await biaInReport();

  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);
  await runMigrations(db);

  expect(await biaInReport()).toEqual(before);
});
