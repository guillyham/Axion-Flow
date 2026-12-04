// Migration 0037 (Meu perfil) against a populated database at the schema before it, as a real
// installation would meet it: people who existed before have every new field empty and show up in
// `report_people` with the company's time zone and no photo; once a person fills their profile in,
// the view shows the job title, the month they joined, the birthday (day and month only) and the
// person's own time zone, but never the phone number or the birth year. Running it again changes
// nothing. The database stops at 0037: 0038 drops the job title, phone, birth date and month
// joined again (migrations-remove-profile-details.test.ts), but installations met 0037 first.
// Raw inserts and updates are the allowed exception to "every write goes through a command": they
// build the old database and stand in for rows the commands would write.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { databaseAtMigration, migrateUpTo } from './migration-testing.js';

const LAST_MIGRATION_BEFORE_MY_PROFILE = '0036_sprint_dates';
const MY_PROFILE = '0037_my_profile';

let db: Db;
let drop: () => Promise<void>;

const ids = { company: newId(), profile: newId(), ana: newId(), bia: newId() };

async function populateOldSchema(): Promise<void> {
  const now = sql.raw(`'2026-11-01 09:00:00.000'`);
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${now}, ${now})`,
    sql`INSERT INTO permission_profiles (id, company_id, name, built_in_role, created_at, updated_at)
        VALUES (${ids.profile}, ${ids.company}, 'Membro', 'member', ${now}, ${now})`,
    sql`INSERT INTO users (id, company_id, username, name, role, profile_id, is_active, locale, created_at, updated_at)
        VALUES (${ids.ana}, ${ids.company}, 'ana', 'Ana', 'member', ${ids.profile}, true, 'pt-BR', ${now}, ${now}),
               (${ids.bia}, ${ids.company}, 'bia', 'Bia', 'member', ${ids.profile}, true, 'pt-BR', ${now}, ${now})`,
  ];
  for (const statement of statements) await db.execute(statement);
}

/** Bia fills in her profile: Recife's time zone, a photo, a phone number and her birth date. */
async function biaFillsInHerProfile(): Promise<void> {
  await db.execute(
    sql`UPDATE users SET job_title = 'Analista de Testes', phone_number = '(11) 98765-4321',
                         birth_date = '1990-03-25', works_here_since = '2021-07-01',
                         time_zone = 'America/Recife', avatar_file_key = ${newId()},
                         avatar_content_type = 'image/png'
        WHERE id = ${ids.bia}`,
  );
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE_MY_PROFILE));
  await populateOldSchema();
  await migrateUpTo(db, MY_PROFILE);
  await biaFillsInHerProfile();
});

afterAll(async () => {
  await drop?.();
});

async function personRow(name: string): Promise<Record<string, unknown>> {
  const rows = await queryRows<Record<string, unknown>>(
    db,
    sql`SELECT * FROM report_people WHERE name = ${name}`,
  );
  return rows[0]!;
}

test('someone from before the migration has an empty profile, the company time zone and no photo', async () => {
  const ana = await personRow('Ana');

  expect(ana).toMatchObject({
    job_title: null,
    works_here_since: null,
    birthday: null,
    time_zone: 'America/Sao_Paulo',
    has_photo: 'Não',
  });
});

test('a filled-in profile shows the job title, the month joined, the birthday and the own time zone', async () => {
  const bia = await personRow('Bia');

  expect(bia).toMatchObject({
    job_title: 'Analista de Testes',
    birthday: '25/03',
    time_zone: 'America/Recife',
    has_photo: 'Sim',
  });
  expect(String(bia.works_here_since)).toMatch(/^2021-07-01/);
});

test('report_people never shows the phone number or the birth year', async () => {
  const bia = await personRow('Bia');
  const values = Object.values(bia).map(String);

  expect(Object.keys(bia)).not.toContain('phone_number');
  expect(Object.keys(bia)).not.toContain('birth_date');
  expect(values.some((value) => value.includes('98765'))).toBe(false);
  expect(values.some((value) => value.includes('1990'))).toBe(false);
});

test('report_people keeps its earlier columns', async () => {
  const ana = await personRow('Ana');

  expect(ana).toMatchObject({
    name: 'Ana',
    username: 'ana',
    role: 'Membro',
    profile: 'Membro',
    is_active: 'Sim',
    is_former_user: 'Não',
    open_task_count: 0,
    language: 'pt-BR',
    company_name: 'Acme',
  });
});

test('running the migration again changes nothing', async () => {
  const before = await personRow('Bia');

  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);
  await migrateUpTo(db, MY_PROFILE);

  expect(await personRow('Bia')).toEqual(before);
});
