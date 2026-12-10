// Regression (owner, 2026-12-04): the migrations had grown to sixteen files that created tables
// and then altered them (events.automation_id, ids changing collation, columns added to tables a
// week old), and a harness that applied only the first two broke the load suite. They were
// squashed into migrations/0000_baseline.sql, which builds each table right the first time. That
// baseline must build exactly the schema the retired chain built, and every database created
// before the squash, finished or stopped partway, must reach that same schema with nothing
// applied twice or skipped. So must an installed database that stopped at a later migration: the
// one before the permission reaches (0020) keeps its profiles as they were.
import { randomBytes } from 'node:crypto';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '@rr/shared';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createDb } from './client.js';
import { migrationsFolder, runMigrations } from './migrate.js';
import { retiredChainFolder } from './retired-chain.js';
import { describeSchema } from './schema-description.js';
import { useTempDir } from './temp-dirs-vitest.js';

const suffix = randomBytes(6).toString('hex');
const databases = {
  fresh: `rr_squash_fresh_${suffix}`,
  finishedChain: `rr_squash_finished_${suffix}`,
  stoppedChain: `rr_squash_stopped_${suffix}`,
  beforeReaches: `rr_squash_before_reaches_${suffix}`,
};
/** Where the stopped database stopped: the last retired migration it applied. */
const STOPPED_AFTER = '0010_planned_targets';
const chainCutShort = useTempDir('squash-chain-cut', { per: 'file' });
/** The last migration before 0020_permission_reach. */
const LAST_BEFORE_REACHES = '0019_imported_negative_time';
const migrationsBeforeReaches = useTempDir('migrations-before-reaches', { per: 'file' });
const companyId = newId();
const profileId = newId();

let admin: Client;
const connections: Client[] = [];

function databaseUrl(name: string): string {
  const url = new URL(process.env.RR_TEST_POSTGRES_URL!);
  url.pathname = '/' + name;
  return url.toString();
}

async function connect(name: string): Promise<Client> {
  const client = new Client({ connectionString: databaseUrl(name) });
  await client.connect();
  connections.push(client);
  return client;
}

/** Runs the application's migrator, as `pnpm dev` and the deployment's `migrate` do. */
async function runAppMigrations(name: string): Promise<void> {
  const db = createDb(databaseUrl(name));
  try {
    await runMigrations(db);
  } finally {
    await db.$client.end();
  }
}

/** Applies the migrations in `folder` as they are, the way databases applied them at the time. */
async function applyMigrationsIn(name: string, folder: string): Promise<void> {
  const db = createDb(databaseUrl(name));
  try {
    await migrate(db, {
      migrationsFolder: folder,
      migrationsSchema: 'public',
      migrationsTable: '__drizzle_migrations',
    });
  } finally {
    await db.$client.end();
  }
}

/** Copies the migrations in `source` to `copy`, whose journal then ends at `lastTag`. */
async function migrationsThrough(source: string, copy: string, lastTag: string): Promise<string> {
  await cp(source, copy, { recursive: true });
  const journalPath = join(copy, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
    entries: { tag: string }[];
  };
  const stop = journal.entries.findIndex((entry) => entry.tag === lastTag);
  expect(stop, `${lastTag} is in the journal`).toBeGreaterThanOrEqual(0);
  journal.entries = journal.entries.slice(0, stop + 1);
  await writeFile(journalPath, JSON.stringify(journal));
  return copy;
}

async function appliedMigrationTimes(client: Client): Promise<string[]> {
  const result = await client.query<{ created_at: string }>(
    'SELECT created_at::text FROM __drizzle_migrations ORDER BY id',
  );
  return result.rows.map((row) => row.created_at);
}

async function retiredChainLength(): Promise<number> {
  const journalPath = join(retiredChainFolder, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: unknown[] };
  return journal.entries.length;
}

/**
 * The journal times of the migrations after the baseline: an old database skips the baseline and
 * applies each of these once, as a new database does.
 */
async function laterMigrationTimes(): Promise<string[]> {
  const journalPath = join(migrationsFolder, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
    entries: { when: number }[];
  };
  return journal.entries.slice(1).map((entry) => String(entry.when));
}

/** A company whose profile Atendimento has two switches, as stored before reaches. */
async function insertProfileWithoutReaches(client: Client): Promise<void> {
  await client.query(
    `INSERT INTO companies (id, name, timezone, created_at, updated_at)
     VALUES ($1, 'Agência Fluxo', 'America/Sao_Paulo', now(), now())`,
    [companyId],
  );
  await client.query(
    `INSERT INTO permission_profiles (id, company_id, name, description, created_at, updated_at)
     VALUES ($1, $2, 'Atendimento', 'Cuida dos chamados', now(), now())`,
    [profileId, companyId],
  );
  await client.query(
    `INSERT INTO permission_profile_grants (profile_id, company_id, permission_key, created_at)
     VALUES ($1, $2, 'tasks.create', now()), ($1, $2, 'tasks.edit_others', now())`,
    [profileId, companyId],
  );
}

let finishedChainTimesBefore: string[];

beforeAll(async () => {
  const serverUrl = new URL(process.env.RR_TEST_POSTGRES_URL!);
  serverUrl.pathname = '/postgres';
  admin = new Client({ connectionString: serverUrl.toString() });
  await admin.connect();
  for (const name of Object.values(databases)) {
    await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
  }

  await runAppMigrations(databases.fresh);

  // The owner's development database: the whole retired chain, then the app after the squash.
  await applyMigrationsIn(databases.finishedChain, retiredChainFolder);
  finishedChainTimesBefore = await appliedMigrationTimes(await connect(databases.finishedChain));
  await runAppMigrations(databases.finishedChain);

  // A database stopped partway, with a company in it, then the app after the squash.
  await applyMigrationsIn(
    databases.stoppedChain,
    await migrationsThrough(retiredChainFolder, chainCutShort.path, STOPPED_AFTER),
  );
  const stopped = await connect(databases.stoppedChain);
  await stopped.query(
    `INSERT INTO companies (id, name, timezone, created_at, updated_at)
     VALUES ($1, 'Agência Fluxo', 'America/Sao_Paulo', now(), now())`,
    [companyId],
  );
  await runAppMigrations(databases.stoppedChain);

  // An installed database without reaches, with a profile of the company's own, then the app.
  await applyMigrationsIn(
    databases.beforeReaches,
    await migrationsThrough(migrationsFolder, migrationsBeforeReaches.path, LAST_BEFORE_REACHES),
  );
  await insertProfileWithoutReaches(await connect(databases.beforeReaches));
  await runAppMigrations(databases.beforeReaches);
}, 240_000);

afterAll(async () => {
  for (const connection of connections) await connection.end();
  for (const name of Object.values(databases)) {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  }
  await admin.end();
});

test('a new database built from the baseline has exactly the schema of the retired chain', async () => {
  const fresh = await describeSchema(await connect(databases.fresh));
  const retired = await describeSchema(await connect(databases.finishedChain));

  expect(fresh.length).toBeGreaterThan(1000);
  expect(fresh).toEqual(retired);
});

test('a database that finished the retired chain applies nothing again, only the later migrations', async () => {
  const timesAfter = await appliedMigrationTimes(await connect(databases.finishedChain));

  expect(finishedChainTimesBefore).toHaveLength(await retiredChainLength());
  expect(timesAfter).toEqual([...finishedChainTimesBefore, ...(await laterMigrationTimes())]);
});

test('a database stopped partway through the retired chain finishes it and keeps its rows', async () => {
  const stopped = await connect(databases.stoppedChain);
  const times = await appliedMigrationTimes(stopped);
  const company = await stopped.query('SELECT name FROM companies WHERE id = $1', [companyId]);

  const later = await laterMigrationTimes();
  expect(times).toHaveLength((await retiredChainLength()) + later.length);
  expect(times.slice(times.length - later.length)).toEqual(later);
  expect(new Set(times).size).toBe(times.length);
  expect(company.rows).toEqual([{ name: 'Agência Fluxo' }]);
  expect(await describeSchema(stopped)).toEqual(
    await describeSchema(await connect(databases.fresh)),
  );
});

test('a database stopped before the reaches gets them, its profiles as they were', async () => {
  const upgraded = await connect(databases.beforeReaches);
  const profiles = await upgraded.query(
    'SELECT name, description, has_reaches FROM permission_profiles WHERE id = $1',
    [profileId],
  );
  const grants = await upgraded.query(
    `SELECT permission_key, reach FROM permission_profile_grants
     WHERE profile_id = $1 ORDER BY permission_key`,
    [profileId],
  );
  const report = await upgraded.query(
    'SELECT permissions FROM report_permission_profiles WHERE profile_id = $1',
    [profileId],
  );

  // The API turns them into reaches as it starts (convert-profiles-to-reaches.ts), not this.
  expect(profiles.rows).toEqual([
    { name: 'Atendimento', description: 'Cuida dos chamados', has_reaches: false },
  ]);
  expect(grants.rows).toEqual([
    { permission_key: 'tasks.create', reach: null },
    { permission_key: 'tasks.edit_others', reach: null },
  ]);
  expect(report.rows).toEqual([{ permissions: 'tasks.create, tasks.edit_others' }]);
  expect(await describeSchema(upgraded)).toEqual(
    await describeSchema(await connect(databases.fresh)),
  );
});
