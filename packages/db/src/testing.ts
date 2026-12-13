// Throwaway PostgreSQL databases clone a fully migrated template, including functions and report views.
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, escapeIdentifier, escapeLiteral } from 'pg';
import { createDb, type Db } from './client.js';
import { migrationsFolder, runMigrations } from './migrate.js';
import { builtInProfileId, insertBuiltInProfiles } from './permission-profiles.js';
import type { BuiltInRole } from '@rr/shared';
export { startLocalPostgres } from './postgres-server.js';
export { tryMachineLock } from './machine-lock.js';
export async function builtInProfileIdFor(
  db: Db,
  companyId: string,
  role: BuiltInRole,
): Promise<string> {
  const existing = await builtInProfileId(db, companyId, role);
  return existing ?? (await insertBuiltInProfiles(db, companyId, new Date()))[role];
}
function serverUrl(): string {
  const url = process.env.RR_TEST_POSTGRES_URL;
  if (!url) throw new Error('RR_TEST_POSTGRES_URL is required; run through the test global setup');
  return url;
}
function databaseUrl(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = '/' + name;
  return parsed.toString();
}
const templates = new Map<string, Promise<string>>();
function migrationHash(): string {
  const hash = createHash('sha256');
  for (const name of readdirSync(migrationsFolder)
    .filter((name) => name.endsWith('.sql'))
    .sort())
    hash.update(name).update(readFileSync(join(migrationsFolder, name)));
  return hash.digest('hex').slice(0, 24);
}
async function buildTemplate(url: string): Promise<string> {
  const name = `rr_template_${migrationHash()}`;
  const admin = new Client({ connectionString: databaseUrl(url, 'postgres') });
  await admin.connect();
  try {
    await admin.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [name]);
    const existing = await admin.query(
      "SELECT shobj_description(oid,'pg_database') AS ready, pg_get_userbyid(datdba)=current_user AS owned FROM pg_database WHERE datname=$1",
      [name],
    );
    if (existing.rows[0]?.ready === 'rr-test-template-ready') return name;
    if (existing.rowCount) {
      if (!existing.rows[0]?.owned) throw new Error('Test template belongs to another role');
      await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    }
    await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
    const db = createDb(databaseUrl(url, name));
    try {
      await runMigrations(db);
    } catch (error) {
      await db.$client.end();
      await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
      throw error;
    }
    await db.$client.end();
    await admin.query(`COMMENT ON DATABASE "${name}" IS 'rr-test-template-ready'`);
    return name;
  } finally {
    await admin.end();
  }
}
async function template(url: string): Promise<string> {
  let pending = templates.get(url);
  if (!pending) {
    pending = buildTemplate(url);
    templates.set(url, pending);
    pending.catch(() => templates.delete(url));
  }
  return pending;
}
export async function prepareTestTemplate(url: string): Promise<void> {
  await template(url);
}
export async function createTestDb(): Promise<{ db: Db; url: string; drop(): Promise<void> }> {
  const root = serverUrl();
  const source = await template(root);
  const name = `rr_test_${randomBytes(12).toString('hex')}`;
  const admin = new Client({ connectionString: databaseUrl(root, 'postgres') });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${source}"`);
    // CREATE DATABASE copies objects, not database ACLs. Restore the baseline's PUBLIC policy.
    await admin.query(`REVOKE TEMPORARY ON DATABASE "${name}" FROM PUBLIC`);
  } finally {
    await admin.end();
  }
  const url = databaseUrl(root, name);
  const db = createDb(url);
  return {
    db,
    url,
    async drop() {
      await db.$client.end();
      const connection = new Client({ connectionString: databaseUrl(root, 'postgres') });
      await connection.connect();
      try {
        await connection.query(`DROP DATABASE "${name}" WITH (FORCE)`);
      } finally {
        await connection.end();
      }
    },
  };
}

const deployFolder = new URL('../../../deploy/postgres/', import.meta.url);

/**
 * A deploy/postgres SQL file as the statements psql would run: comments dropped, `:"name"`
 * replaced by a quoted identifier and `:'name'` by a quoted literal. Statements one at a time,
 * because CREATE DATABASE cannot run inside the transaction of a multi-statement query.
 */
function deploySqlStatements(file: string, variables: Record<string, string>): string[] {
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

/**
 * Runs a deploy/postgres SQL file (create-roles.sql, database-privileges.sql,
 * grant-runtime-role.sql) on the test server at `url`, with its psql variables, as the bundled
 * PostgreSQL's first start and `db-grants` do.
 */
export async function runDeploySqlFile(
  url: string,
  file: string,
  variables: Record<string, string>,
): Promise<void> {
  const connection = new Client({ connectionString: url });
  await connection.connect();
  try {
    for (const statement of deploySqlStatements(file, variables)) await connection.query(statement);
  } finally {
    await connection.end();
  }
}
