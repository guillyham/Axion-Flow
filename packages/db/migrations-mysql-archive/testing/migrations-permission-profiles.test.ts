// Migration 0019 (permission profiles, spec §23) against a database at 0018 that holds two
// companies with people of every role, as a real installation would: each company gets the four
// built-in profiles, each person the one of their role, with the default grants, and nobody is
// left without a profile. Then it runs again, as after a stop halfway, and changes nothing.
// Raw SQL is the allowed exception here: it builds the old database.
import { DEFAULT_GRANTS, newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE_PROFILES = '0018_usernames';

let db: Db;
let drop: () => Promise<void>;

const companies = [newId(), newId()];
const roles = ['admin', 'manager', 'member', 'guest'] as const;

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE_PROFILES));
  for (const [index, companyId] of companies.entries()) {
    await db.execute(
      sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
          VALUES (${companyId}, ${`Empresa ${index}`}, 'America/Sao_Paulo', NOW(3), NOW(3))`,
    );
    for (const role of roles) {
      await db.execute(
        sql`INSERT INTO users (id, company_id, username, email, name, role, is_active, locale, created_at, updated_at)
            VALUES (${newId()}, ${companyId}, ${`${role}-${index}`}, ${`${role}-${index}@example.com`}, ${`Pessoa ${role}`},
              ${role}, true, 'pt-BR', NOW(3), NOW(3))`,
      );
    }
  }
  await runMigrations(db);
});

afterAll(async () => {
  await drop?.();
});

type ProfileOfPerson = { company_id: string; role: string; built_in_role: string; name: string };

const profilesOfPeople = () =>
  queryRows<ProfileOfPerson>(
    db,
    sql`SELECT person.company_id, person.role, profile.built_in_role, profile.name
        FROM users AS person JOIN permission_profiles AS profile ON profile.id = person.profile_id
        ORDER BY person.company_id, person.role`,
  );

test('every company gets the four built-in profiles', async () => {
  const rows = await queryRows<{ company_id: string; built_in_role: string; name: string }>(
    db,
    sql`SELECT company_id, built_in_role, name FROM permission_profiles ORDER BY company_id, name`,
  );
  for (const companyId of companies) {
    expect(rows.filter((row) => row.company_id === companyId).map((row) => row.name)).toEqual([
      'Administrador (P.O.)',
      'Convidado',
      'Gestor',
      'Membro',
    ]);
  }
});

test('every person gets the built-in profile of their role, in their own company', async () => {
  const rows = await profilesOfPeople();
  expect(rows).toHaveLength(companies.length * roles.length);
  for (const row of rows) expect(row.built_in_role).toBe(row.role);

  const sameCompany = await queryRows<{ count: number }>(
    db,
    sql`SELECT COUNT(*) AS count FROM users AS person
        JOIN permission_profiles AS profile ON profile.id = person.profile_id
        WHERE profile.company_id <> person.company_id`,
  );
  expect(Number(sameCompany[0]!.count)).toBe(0);
});

test('Gestor and Membro get the default grants; Administrador and Convidado have no rows', async () => {
  const rows = await queryRows<{ built_in_role: string; permission_key: string }>(
    db,
    sql`SELECT profile.built_in_role, grant_row.permission_key
        FROM permission_profile_grants AS grant_row
        JOIN permission_profiles AS profile ON profile.id = grant_row.profile_id
        WHERE profile.company_id = ${companies[0]}`,
  );
  const keysOf = (role: string) =>
    rows
      .filter((row) => row.built_in_role === role)
      .map((row) => row.permission_key)
      .sort();
  expect(keysOf('manager')).toEqual(DEFAULT_GRANTS.manager.map((grant) => grant.key).sort());
  expect(keysOf('member')).toEqual(DEFAULT_GRANTS.member.map((grant) => grant.key).sort());
  expect(keysOf('admin')).toEqual([]);
  expect(keysOf('guest')).toEqual([]);
});

test('a person cannot be left without a profile', async () => {
  await expect(
    db.execute(
      sql`INSERT INTO users (id, company_id, username, email, name, role, is_active, locale, created_at, updated_at)
          VALUES (${newId()}, ${companies[0]}, 'sem-perfil', 'sem-perfil@example.com', 'Sem perfil', 'member',
            true, 'pt-BR', NOW(3), NOW(3))`,
    ),
  ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/profile_id/) } });
});

test('running the migration again changes nothing', async () => {
  const before = await profilesOfPeople();
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);
  await runMigrations(db);
  expect(await profilesOfPeople()).toEqual(before);
  const count = await queryRows<{ count: number }>(
    db,
    sql`SELECT COUNT(*) AS count FROM permission_profiles`,
  );
  expect(Number(count[0]!.count)).toBe(companies.length * roles.length);
});
