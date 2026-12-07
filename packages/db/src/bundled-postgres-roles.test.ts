// The bundled PostgreSQL's roles (docker-compose.bundled-postgres.yml), on the throwaway test
// server: the SQL files the first start and the `db-grants` service run, in the same order,
// with the real migrations in between, run as the migrator. The runtime role must end up with
// rows only: no DDL, no administrative rights, and `events` it can only add to and mark
// dispatched. Docker itself is not available where the tests run; the compose file's own rules
// are in docker-compose.regression.test.ts.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { newId } from '@rr/shared';
import { Client, escapeIdentifier, escapeLiteral } from 'pg';
import { createDb, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { companies, events } from './schema/index.js';

const deployFolder = new URL('../../../deploy/postgres/', import.meta.url);
const suffix = randomBytes(4).toString('hex');
const names = {
  database: `rr_bundled_${suffix}`,
  migrator_role: `rr_migrator_${suffix}`,
  app_role: `rr_app_${suffix}`,
};
const passwords = {
  migrator_password: randomBytes(24).toString('hex'),
  app_password: randomBytes(24).toString('hex'),
};

/**
 * A deploy/postgres SQL file as the statements psql would run: comments dropped, `:"name"`
 * replaced by a quoted identifier and `:'name'` by a quoted literal. Statements one at a time,
 * because CREATE DATABASE cannot run inside the transaction of a multi-statement query.
 */
function statementsOf(file: string, variables: Record<string, string>): string[] {
  const script = readFileSync(new URL(file, deployFolder), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .replace(/:"(\w+)"/g, (_, name: string) => escapeIdentifier(variableOf(variables, name)))
    .replace(/:'(\w+)'/g, (_, name: string) => escapeLiteral(variableOf(variables, name)));
  return script
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
}

function variableOf(variables: Record<string, string>, name: string): string {
  const value = variables[name];
  if (value === undefined) throw new Error(`psql variable ${name} is not set`);
  return value;
}

/** A URL of the test server, for this database, as this user. */
function urlFor(database: string, login?: { user: string; password: string }): string {
  const url = new URL(process.env.RR_TEST_POSTGRES_URL!);
  url.pathname = '/' + database;
  if (login) {
    url.username = login.user;
    url.password = login.password;
  }
  return url.toString();
}

async function runFile(url: string, file: string, variables: Record<string, string>) {
  const connection = new Client({ connectionString: url });
  await connection.connect();
  try {
    for (const statement of statementsOf(file, variables)) await connection.query(statement);
  } finally {
    await connection.end();
  }
}

const migratorUrl = urlFor(names.database, {
  user: names.migrator_role,
  password: passwords.migrator_password,
});
const appUrl = urlFor(names.database, { user: names.app_role, password: passwords.app_password });
let app: Db;
let migrator: Db;
const companyId = newId();

beforeAll(async () => {
  // First start of the volume (initdb/10-axion-flow.sh), as the superuser.
  await runFile(urlFor('postgres'), 'create-roles.sql', { ...names, ...passwords });
  await runFile(urlFor(names.database), 'database-privileges.sql', names);
  // `migrate`, as the migrator.
  migrator = createDb(migratorUrl);
  await runMigrations(migrator);
  // `db-grants`, as the migrator.
  await runFile(migratorUrl, 'grant-runtime-role.sql', names);
  app = createDb(appUrl);
  await app.insert(companies).values({
    id: companyId,
    name: 'Agência Fluxo',
    timezone: 'America/Sao_Paulo',
  });
}, 120_000);

afterAll(async () => {
  await app?.$client.end();
  await migrator?.$client.end();
  const root = new Client({ connectionString: urlFor('postgres') });
  await root.connect();
  try {
    await root.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(names.database)} WITH (FORCE)`);
    await root.query(`DROP ROLE IF EXISTS ${escapeIdentifier(names.app_role)}`);
    await root.query(`DROP ROLE IF EXISTS ${escapeIdentifier(names.migrator_role)}`);
  } finally {
    await root.end();
  }
});

/** The SQLSTATE a statement fails with, as the runtime role; null when it succeeds. */
async function failureAsApp(statement: string): Promise<string | null> {
  try {
    await app.$client.query(statement);
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'unknown';
  }
}

const PERMISSION_DENIED = '42501';

async function storeEvent(): Promise<string> {
  const id = newId();
  await app.insert(events).values({
    id,
    companyId,
    type: 'client.created',
    entityType: 'client',
    entityId: newId(),
    actorType: 'system',
    actorId: 'system',
    payload: { after: { name: 'Cliente Fluxo', isActive: true } },
    occurredAt: new Date('2026-12-07T10:00:00.000Z'),
  });
  return id;
}

describe('the bundled PostgreSQL roles', () => {
  test('the migrator owns the database and is no administrator', async () => {
    const { rows } = await migrator.$client.query(
      `SELECT pg_get_userbyid(datdba) AS owner, rolsuper, rolcreatedb, rolcreaterole
         FROM pg_database, pg_roles WHERE datname = current_database() AND rolname = current_user`,
    );
    expect(rows[0]).toEqual({
      owner: names.migrator_role,
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
    });
  });

  test('the runtime role has no administrative rights', async () => {
    const { rows } = await app.$client.query(
      `SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
         FROM pg_roles WHERE rolname = current_user`,
    );
    expect(rows[0]).toEqual({
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolreplication: false,
      rolbypassrls: false,
    });
  });

  test('the runtime role reads and writes rows and reads the report views', async () => {
    const updated = await app.$client.query(
      `UPDATE companies SET name = 'Agência Fluxo Ltda' WHERE id = $1`,
      [companyId],
    );
    expect(updated.rowCount).toBe(1);
    expect(await failureAsApp('SELECT count(*) FROM report_tasks')).toBeNull();
  });

  test('the runtime role cannot change the schema', async () => {
    expect(await failureAsApp('CREATE TABLE intruder (id integer)')).toBe(PERMISSION_DENIED);
    expect(await failureAsApp('CREATE TEMPORARY TABLE intruder (id integer)')).toBe(
      PERMISSION_DENIED,
    );
    expect(await failureAsApp('ALTER TABLE tasks ADD COLUMN intruder integer')).toBe(
      PERMISSION_DENIED,
    );
    expect(await failureAsApp('DROP TABLE tasks')).toBe(PERMISSION_DENIED);
    expect(await failureAsApp('TRUNCATE companies CASCADE')).toBe(PERMISSION_DENIED);
    expect(
      await failureAsApp('CREATE FUNCTION intruder() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql'),
    ).toBe(PERMISSION_DENIED);
  });

  test('on events the runtime role only adds rows and sets dispatched_at', async () => {
    const id = await storeEvent();
    const dispatched = await app.$client.query(
      'UPDATE events SET dispatched_at = now() WHERE id = $1',
      [id],
    );
    expect(dispatched.rowCount).toBe(1);

    // Refused by the grants themselves, before migration 0002's triggers are asked.
    expect(await failureAsApp(`UPDATE events SET type = 'client.deleted' WHERE id = '${id}'`)).toBe(
      PERMISSION_DENIED,
    );
    expect(await failureAsApp(`DELETE FROM events WHERE id = '${id}'`)).toBe(PERMISSION_DENIED);
    expect(await failureAsApp('TRUNCATE events')).toBe(PERMISSION_DENIED);
  });

  test('tables a later migration creates are the runtime role’s at once', async () => {
    await migrator.$client.query('CREATE TABLE later_release_rows (id integer)');
    expect(await failureAsApp('INSERT INTO later_release_rows VALUES (1)')).toBeNull();
    expect(await failureAsApp('DELETE FROM later_release_rows')).toBeNull();
    await migrator.$client.query('DROP TABLE later_release_rows');
  });

  test('applying the runtime grants again changes nothing', async () => {
    await runFile(migratorUrl, 'grant-runtime-role.sql', names);
    expect(await failureAsApp(`DELETE FROM events`)).toBe(PERMISSION_DENIED);
    expect(await failureAsApp('SELECT count(*) FROM events')).toBeNull();
  });
});
