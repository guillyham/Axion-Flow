// The username migration (0018) runs against a populated database at the schema before it, as a
// real installation would meet it: every existing person gets a username (imported people by
// the importer's first-name rule, the others by their email), the email becomes optional, and
// the people views show the username. Also: a run that failed partway runs again cleanly.
// Raw inserts are the allowed exception to "every write goes through a command": they build the
// old database, which has no username to give.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { newId, usernamesFromName } from '@rr/shared';
import { sql } from 'drizzle-orm';
import mysql from 'mysql2/promise';
import { createDb, isDuplicateEntryError, queryRows, type Db } from './client.js';
import { migrationsFolder, runMigrations } from './migrate.js';
import { migrateUpTo } from './migration-testing.js';

const LAST_MIGRATION_BEFORE_USERNAMES = '0017_integrity';
const USERNAME_MIGRATION = '0018_usernames';

let db: Db;
/** Everyone's username right after the migration, before any test adds a person. */
let migratedUsernames: { id: string; username: string }[];
const databaseNames: string[] = [];

async function onServer(statement: string): Promise<void> {
  const connection = await mysql.createConnection({ uri: process.env.RR_TEST_MYSQL_URL! });
  try {
    await connection.query(statement);
  } finally {
    await connection.end();
  }
}

const companies = { acme: newId(), other: newId() };

type OldPerson = {
  email: string;
  name: string;
  /** Imported from Runrun.it: has a Runrun.it id in `external_refs`. */
  runrunitId?: string;
  /** Can already log in (the admin who ran seed-admin, even when linked to Runrun.it). */
  hasPassword?: boolean;
  companyId?: string;
};

/** In creation order, a minute apart: the older person keeps a username both would get. */
const oldPeople = {
  admin: { email: 'gt@rr.local', name: 'G T', hasPassword: true },
  aercio: { email: 'aercio.silva@acme.test', name: 'Aércio Silva', runrunitId: 'aercio-silva' },
  aercioSantos: { email: 'as@acme.test', name: 'AÉRCIO dos Santos', runrunitId: 'aercio-santos' },
  aercioSantosAgain: { email: 'as2@acme.test', name: 'Aércio Santos', runrunitId: 'aercio-s-2' },
  joao: { email: 'jds@acme.test', name: 'João da Silva', runrunitId: 'joao-da-silva' },
  conceicao: { email: 'ca@acme.test', name: 'Conceição Araújo', runrunitId: 'conceicao-araujo' },
  linkedAdmin: {
    email: 'mlima@acme.test',
    name: 'Maria Lima',
    runrunitId: 'maria-lima',
    hasPassword: true,
  },
  noUsableName: { email: 'gtx@acme.test', name: 'G T', runrunitId: 'g-t' },
  aercioByEmail: { email: 'aercio@outra.test', name: 'Outro', companyId: companies.other },
  firstAna: { email: 'ana@acme.test', name: 'Ana' },
  secondAna: { email: 'ana@outra.test', name: 'Ana', companyId: companies.other },
  plusSign: { email: 'Bia+Rr@outra.test', name: 'Bia', companyId: companies.other },
} satisfies Record<string, OldPerson>;

const ids = Object.fromEntries(Object.keys(oldPeople).map((key) => [key, newId()])) as Record<
  keyof typeof oldPeople,
  string
>;

/**
 * One imported person per letter of U+00C0–U+017F, capital and small, named `<letter>x<n> Teste`:
 * the migration must fold each letter as `usernamesFromName` does (`Éx12 Teste` → `ex12`).
 */
const letterPeople = [...Array(0x17f - 0xc0 + 1).keys()]
  .map((offset) => String.fromCodePoint(0xc0 + offset))
  .filter((letter) => /\p{L}/u.test(letter))
  .map((letter, index) => ({ id: newId(), letter, name: `${letter}x${index} Teste` }));

/** Two companies at the schema before usernames, with the people above. */
async function populateOldSchema(target: Db): Promise<void> {
  for (const [id, name] of [
    [companies.acme, 'Acme'],
    [companies.other, 'Outra'],
  ]) {
    await target.execute(sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
      VALUES (${id}, ${name}, 'America/Sao_Paulo', '2026-11-27 12:00:00.000', '2026-11-27 12:00:00.000')`);
  }
  let minute = 0;
  for (const [key, person] of Object.entries(oldPeople) as [string, OldPerson][]) {
    const id = ids[key as keyof typeof oldPeople];
    const companyId = person.companyId ?? companies.acme;
    const createdAt = `2026-11-27 12:${String(minute++).padStart(2, '0')}:00.000`;
    const passwordHash = person.hasPassword ? '$argon2id$v=19$stand-in' : null;
    await target.execute(sql`INSERT INTO users
        (id, company_id, email, name, role, password_hash, is_active, locale, created_at, updated_at)
      VALUES (${id}, ${companyId}, ${person.email}, ${person.name}, 'member', ${passwordHash}, true,
              'pt-BR', ${createdAt}, ${createdAt})`);
    if (person.runrunitId === undefined) continue;
    await target.execute(sql`INSERT INTO external_refs
        (id, company_id, source, entity_type, external_id, internal_id, created_at, updated_at)
      VALUES (${newId()}, ${companyId}, 'runrunit', 'user', ${person.runrunitId}, ${id},
              ${createdAt}, ${createdAt})`);
  }
  await populateLetterPeople(target);
}

async function populateLetterPeople(target: Db): Promise<void> {
  const createdAt = '2026-11-27 13:00:00.000';
  const userRows = letterPeople.map(
    (person, index) =>
      sql`(${person.id}, ${companies.acme}, ${`letra${index}@acme.test`}, ${person.name},
           'member', true, 'pt-BR', ${createdAt}, ${createdAt})`,
  );
  await target.execute(sql`INSERT INTO users
      (id, company_id, email, name, role, is_active, locale, created_at, updated_at)
    VALUES ${sql.join(userRows, sql`, `)}`);
  const refRows = letterPeople.map(
    (person, index) =>
      sql`(${newId()}, ${companies.acme}, 'runrunit', 'user', ${`letra-${index}`}, ${person.id},
           ${createdAt}, ${createdAt})`,
  );
  await target.execute(sql`INSERT INTO external_refs
      (id, company_id, source, entity_type, external_id, internal_id, created_at, updated_at)
    VALUES ${sql.join(refRows, sql`, `)}`);
}

/** A new database at the schema before usernames, holding the people above. */
async function oldDatabase(): Promise<Db> {
  const name = `rr_migration_${newId().toLowerCase()}`;
  databaseNames.push(name);
  await onServer(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  const url = new URL(process.env.RR_TEST_MYSQL_URL!);
  url.pathname = `/${name}`;
  const oldDb = createDb(url.toString());
  await migrateUpTo(oldDb, LAST_MIGRATION_BEFORE_USERNAMES);
  await populateOldSchema(oldDb);
  return oldDb;
}

/** The username migration's statements, split as the migrator splits them. */
function usernameStatements(): string[] {
  const text = readFileSync(join(migrationsFolder, `${USERNAME_MIGRATION}.sql`), 'utf8');
  return text.split('--> statement-breakpoint');
}

/** Runs the first `count` statements on one connection, like a run that failed after them. */
async function runPartly(target: Db, count: number): Promise<void> {
  const connection = await target.$client.getConnection();
  try {
    for (const statement of usernameStatements().slice(0, count)) {
      await connection.query(statement);
    }
  } finally {
    connection.release();
  }
}

async function allUsernames(target: Db): Promise<{ id: string; username: string }[]> {
  return queryRows(target, sql`SELECT id, username FROM users ORDER BY id`);
}

beforeAll(async () => {
  db = await oldDatabase();
  await runMigrations(db);
  migratedUsernames = await allUsernames(db);
});

afterAll(async () => {
  await db.$client.end();
  for (const name of databaseNames) await onServer(`DROP DATABASE IF EXISTS \`${name}\``);
});

async function usernameOf(userId: string): Promise<string | undefined> {
  const [row] = await queryRows<{ username: string }>(
    db,
    sql`SELECT username FROM users WHERE id = ${userId}`,
  );
  return row?.username;
}

test('the admin made by seed-admin as gt@rr.local logs in as gt', async () => {
  expect(await usernameOf(ids.admin)).toBe('gt');
});

test('a person imported from Runrun.it gets their first name without accents', async () => {
  expect(await usernameOf(ids.aercio)).toBe('aercio');
  expect(await usernameOf(ids.joao)).toBe('joao');
  expect(await usernameOf(ids.conceicao)).toBe('conceicao');
});

test('a taken first name gets the next name added, skipping da/dos, then a number', async () => {
  expect(await usernameOf(ids.aercioSantos)).toBe('aercio.santos');
  expect(await usernameOf(ids.aercioSantosAgain)).toBe('aercio.santos-2');
});

test('an imported person who could already log in keeps their email local part', async () => {
  expect(await usernameOf(ids.linkedAdmin)).toBe('mlima');
});

test('an imported name with no usable part falls back to the email local part', async () => {
  expect(await usernameOf(ids.noUsableName)).toBe('gtx');
});

test('people not imported get their email local part, numbered after whoever had it first', async () => {
  expect(await usernameOf(ids.firstAna)).toBe('ana');
  expect(await usernameOf(ids.secondAna)).toBe('ana-2');
  expect(await usernameOf(ids.aercioByEmail)).toBe('aercio-2');
});

test('a local part with capitals and other characters becomes a valid username', async () => {
  expect(await usernameOf(ids.plusSign)).toBe('bia-rr');
});

test('accents are folded as username.ts does, for every letter of U+00C0–U+017F', async () => {
  const folded = await Promise.all(
    letterPeople.map(async (person) => ({
      letter: person.letter,
      username: await usernameOf(person.id),
    })),
  );
  const expected = letterPeople.map((person) => ({
    letter: person.letter,
    username: usernamesFromName(person.name)[0],
  }));
  expect(folded).toEqual(expected);
});

test('the Portuguese accented letters become their plain letters', async () => {
  const idOf = new Map(letterPeople.map((person) => [person.letter, person.id]));
  const portuguese = { á: 'a', â: 'a', ã: 'a', à: 'a', Ç: 'c', é: 'e', Ê: 'e', í: 'i' };
  const more = { ó: 'o', Ô: 'o', õ: 'o', ú: 'u', ü: 'u' };
  for (const [letter, plain] of Object.entries({ ...portuguese, ...more })) {
    const username = await usernameOf(idOf.get(letter)!);
    expect(username?.charAt(0), letter).toBe(plain);
  }
});

test('the helper tables the migration used are gone', async () => {
  const tables = await queryRows(db, sql`SHOW TABLES LIKE 'username\\_%'`);
  expect(tables).toEqual([]);
});

test('the people and assignee views show the username, and the email stays', async () => {
  const [person] = await queryRows<{ username: string; email: string }>(
    db,
    sql`SELECT username, email FROM report_people WHERE user_id = ${ids.admin}`,
  );
  expect(person).toEqual({ username: 'gt', email: 'gt@rr.local' });
  const columns = await queryRows<{ name: string }>(
    db,
    sql`SELECT column_name AS name FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name = 'report_task_assignees'
          AND column_name IN ('person_username', 'person_email') ORDER BY column_name`,
  );
  expect(columns.map((column) => column.name)).toEqual(['person_email', 'person_username']);
});

/** The company's built-in Membro profile: every person has one since 0019_permission_profiles. */
const memberProfileOf = (companyId: string) =>
  sql`(SELECT id FROM permission_profiles WHERE company_id = ${companyId} AND built_in_role = 'member')`;

test('every email is kept, and a new person can be added without one', async () => {
  const [ana] = await queryRows<{ email: string }>(
    db,
    sql`SELECT email FROM users WHERE id = ${ids.firstAna}`,
  );
  expect(ana?.email).toBe('ana@acme.test');
  await db.execute(sql`INSERT INTO users (id, company_id, username, name, role, profile_id, created_at, updated_at)
    VALUES (${newId()}, ${companies.acme}, 'sem-email', 'Sem Email', 'member',
      ${memberProfileOf(companies.acme)}, NOW(3), NOW(3))`);
});

test('after the migration a username is taken once across all companies', async () => {
  const error = await db
    .execute(
      sql`INSERT INTO users (id, company_id, username, name, role, profile_id, created_at, updated_at)
        VALUES (${newId()}, ${companies.other}, 'gt', 'Outro GT', 'member',
          ${memberProfileOf(companies.other)}, NOW(3), NOW(3))`,
    )
    .catch((caught: unknown) => caught);
  expect(isDuplicateEntryError(error)).toBe(true);
});

// MySQL commits each DDL statement on its own: a run that stops halfway leaves its first steps
// done, and the migrator runs the whole migration again the next time.
describe('a run that failed partway runs again to the same usernames', () => {
  const statementIndex = (marker: string) =>
    usernameStatements().findIndex((statement) => statement.includes(marker));
  const stopPoints = [
    { after: 'the username column was added', count: () => statementIndex('DEALLOCATE') + 1 },
    {
      after: 'the helper tables were filled',
      count: () => statementIndex('-- The oldest person with a first choice gets it.'),
    },
    {
      after: 'the unique key was added',
      count: () => statementIndex('DEALLOCATE PREPARE add_username_unique') + 1,
    },
  ];

  test.each(stopPoints)('after $after', async ({ count }) => {
    const retried = await oldDatabase();
    try {
      await runPartly(retried, count());
      await runMigrations(retried);
      expect(await allUsernames(retried)).toEqual(migratedUsernames);
    } finally {
      await retried.$client.end();
    }
  });
});
