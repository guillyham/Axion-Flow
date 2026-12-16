// The databases the backup and restore tests use: PostgreSQL's own client tools (opt-in, the bundled
// test PostgreSQL has none), a database set up as an install's, and what is in one, to compare two.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createDb, runMigrations } from '@rr/db';
import { runDeploySqlFile } from '@rr/db/testing';
import { onTestFinished } from 'vitest';
import { majorOfVersionNum, pgToolPath } from '../backups/dump.js';
import { buildTestApp, createTestProject, loginAs, seedCompany } from './helpers.js';

/** Connections to the test server, as the URL's user; the caller ends them. */
export function connect(url: string) {
  return createDb(url).$client;
}

export function quoteIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** A URL of the test server, for this database, as this user (the superuser by default). */
export function urlFor(database: string, login?: { user: string; password: string }): string {
  const url = new URL(process.env.RR_TEST_POSTGRES_URL!);
  url.pathname = '/' + database;
  if (login) {
    url.username = login.user;
    url.password = login.password;
  }
  return url.toString();
}

export async function serverVersionNumAt(url: string): Promise<number> {
  return Number(await setting(url, 'server_version_num'));
}

export async function setting(
  url: string,
  name: 'server_version' | 'server_version_num',
): Promise<string> {
  const client = connect(url);
  try {
    const { rows } = await client.query<Record<string, string>>(`SHOW ${name}`);
    return rows[0]![name]!;
  } finally {
    await client.end();
  }
}

/** The major of the client tools in `folder`, from `pg_dump --version`; null when it cannot run. */
export function clientMajorIn(folder: string): number | null {
  const result = spawnSync(pgToolPath(folder, 'pg_dump'), ['--version'], {
    windowsHide: true,
    encoding: 'utf8',
  });
  const major = /\(PostgreSQL\) (\d+)/.exec(result.stdout ?? '')?.[1];
  return major ? Number(major) : null;
}

export function hasClientTools(folder: string): boolean {
  return existsSync(pgToolPath(folder, 'pg_dump')) && existsSync(pgToolPath(folder, 'pg_restore'));
}

/**
 * The client tools folder to use, or why the round trip cannot run here. The test server is asked
 * for its version only once a folder is found, so a machine without the tools skips at once.
 */
export async function clientTools(): Promise<{ folder: string } | { skipReason: string }> {
  const chosen = process.env.RR_TEST_PG_CLIENT_BIN_DIR;
  const serverBinaries = process.env.RR_TEST_POSTGRES_BIN_DIR;
  const folder =
    chosen ?? (serverBinaries && hasClientTools(serverBinaries) ? serverBinaries : undefined);
  if (!folder) return { skipReason: 'no pg_dump/pg_restore found: set RR_TEST_PG_CLIENT_BIN_DIR' };
  if (!hasClientTools(folder)) return { skipReason: `no pg_dump/pg_restore in ${folder}` };
  const clientMajor = clientMajorIn(folder);
  if (clientMajor === null) return { skipReason: `pg_dump in ${folder} does not run` };
  const serverMajor = majorOfVersionNum(await serverVersionNumAt(urlFor('postgres')));
  if (clientMajor < serverMajor)
    return {
      skipReason: `pg_dump ${clientMajor} is older than the PostgreSQL ${serverMajor} test server`,
    };
  return { folder };
}

export async function dropDatabaseAndRoles(database: string, roleNames: string[]): Promise<void> {
  const root = connect(urlFor('postgres'));
  try {
    await root.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(database)} WITH (FORCE)`);
    for (const role of roleNames) await root.query(`DROP ROLE IF EXISTS ${quoteIdentifier(role)}`);
  } finally {
    await root.end();
  }
}

/**
 * What a `public`-only dump leaves out, created by the superuser before the restore, as the
 * bundled PostgreSQL's first start and the baseline do (vector only where it is installed).
 */
export async function createExtensions(url: string): Promise<void> {
  const client = connect(url);
  try {
    const { rowCount } = await client.query(
      "SELECT 1 FROM pg_available_extensions WHERE name = 'vector'",
    );
    if (rowCount) await client.query('CREATE EXTENSION IF NOT EXISTS vector');
    await client.query('CREATE EXTENSION IF NOT EXISTS unaccent');
    await client.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
  } finally {
    await client.end();
  }
}

/** A database as install.sh leaves it: its own migrator and app roles, migrated, nothing in it. */
export type Install = {
  superuserUrl: string;
  migratorUrl: string;
  appUrl: string;
  appRole: string;
};

/** A fresh install on the test server, dropped when the test ends. */
export async function installForThisTest(): Promise<Install> {
  const suffix = randomBytes(4).toString('hex');
  const database = `rr_install_${suffix}`;
  const roles = {
    migrator_role: `rr_migrator_${suffix}`,
    app_role: `rr_app_${suffix}`,
    migrator_password: randomBytes(24).toString('hex'),
    app_password: randomBytes(24).toString('hex'),
  };
  onTestFinished(() => dropDatabaseAndRoles(database, [roles.app_role, roles.migrator_role]));
  const superuserUrl = urlFor(database);
  const migratorUrl = urlFor(database, {
    user: roles.migrator_role,
    password: roles.migrator_password,
  });
  await runDeploySqlFile(urlFor('postgres'), 'create-roles.sql', { ...roles, database });
  await runDeploySqlFile(superuserUrl, 'database-privileges.sql', { ...roles, database });
  await createExtensions(superuserUrl);
  const db = createDb(migratorUrl);
  try {
    await runMigrations(db);
  } finally {
    await db.$client.end();
  }
  await runDeploySqlFile(migratorUrl, 'grant-runtime-role.sql', { ...roles, database });
  return {
    superuserUrl,
    migratorUrl,
    appUrl: urlFor(database, { user: roles.app_role, password: roles.app_password }),
    appRole: roles.app_role,
  };
}

/**
 * What the schema is made of, apart from the extensions: tables, views, indexes and sequences,
 * functions, constraints, triggers, enums, the rr_ci collation and the text search setup.
 */
export async function schemaObjects(url: string): Promise<string[]> {
  const client = connect(url);
  const ours = (catalog: string, column: string) =>
    `n.nspname = 'public' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = '${catalog}'::regclass AND d.objid = ${column} AND d.deptype = 'e')`;
  try {
    const { rows } = await client.query<{ object: string }>(
      `SELECT 'relation ' || c.relkind::text || ' ' || c.relname AS object FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${ours('pg_class', 'c.oid')}
       UNION ALL SELECT 'function ' || p.proname FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${ours('pg_proc', 'p.oid')}
       UNION ALL SELECT 'type ' || t.typname FROM pg_type t
         JOIN pg_namespace n ON n.oid = t.typnamespace WHERE ${ours('pg_type', 't.oid')}
       UNION ALL SELECT 'constraint ' || co.conname FROM pg_constraint co
         JOIN pg_namespace n ON n.oid = co.connamespace WHERE n.nspname = 'public'
       UNION ALL SELECT 'trigger ' || tgname FROM pg_trigger WHERE NOT tgisinternal
       UNION ALL SELECT 'collation ' || co.collname FROM pg_collation co
         JOIN pg_namespace n ON n.oid = co.collnamespace WHERE n.nspname = 'public'
       UNION ALL SELECT 'text search ' || cfg.cfgname FROM pg_ts_config cfg
         JOIN pg_namespace n ON n.oid = cfg.cfgnamespace WHERE ${ours('pg_ts_config', 'cfg.oid')}
       ORDER BY 1`,
    );
    return rows.map((row) => row.object);
  } finally {
    await client.end();
  }
}

/** Rows in every table of the `public` schema, by table name. */
export async function rowCounts(url: string): Promise<Map<string, number>> {
  const client = connect(url);
  try {
    const { rows: tables } = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
    );
    const counts = new Map<string, number>();
    for (const { table_name } of tables) {
      const { rows } = await client.query<{ count: string }>(
        `SELECT count(*) AS count FROM ${quoteIdentifier(table_name)}`,
      );
      counts.set(table_name, Number(rows[0]!.count));
    }
    return counts;
  } finally {
    await client.end();
  }
}

/** One query on a connection of its own. */
export async function query<T extends object>(url: string, text: string): Promise<T[]> {
  const client = connect(url);
  try {
    return (await client.query<T>(text)).rows;
  } finally {
    await client.end();
  }
}

/** A company with one task, made through the API as the app's role. */
export async function withATask(install: Install) {
  const db = createDb(install.appUrl);
  const t = await buildTestApp({ db });
  onTestFinished(async () => {
    await t.close();
    await db.$client.end();
  });
  const { admin } = await seedCompany(db);
  const headers = { cookie: await loginAs(t.app, admin) };
  const projectId = await createTestProject(db, admin);
  const post = async (url: string, payload: object) =>
    (await t.app.inject({ method: 'POST', url, headers, payload })).json() as {
      id: string;
      number: number;
    };
  const board = await post('/api/v1/boards', { name: 'Produto' });
  const addTask = (title: string) => post('/api/v1/tasks', { boardId: board.id, projectId, title });
  await addTask('Antes do backup');
  return { t, admin, headers, addTask };
}

export const taskTitles = async (install: Install) =>
  (await query<{ title: string }>(install.appUrl, 'SELECT title FROM tasks ORDER BY number')).map(
    (row) => row.title,
  );

/** The folder of real tools a restore needs, or why its tests skip here. */
export async function restoreTools(): Promise<{ binDir: string; skipReason: string | null }> {
  const tools = await clientTools();
  if ('skipReason' in tools) return { binDir: '', skipReason: tools.skipReason };
  const hasPsql = existsSync(pgToolPath(tools.folder, 'psql'));
  return { binDir: tools.folder, skipReason: hasPsql ? null : `no psql in ${tools.folder}` };
}
