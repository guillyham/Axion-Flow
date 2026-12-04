// A migration edited after a database applied it is refused, not silently missed: Drizzle never
// runs an applied migration again, and unreleased migrations are edited in place
// (docs/development.md, "Migrations"). Line endings are not edits: git checks the files out
// with CRLF on Windows and LF elsewhere.
import { randomBytes } from 'node:crypto';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { expect, test } from 'vitest';
import { createDb, type Db } from './client.js';
import { assertNoEditedMigrations, EditedMigrationError } from './edited-migrations.js';
import { migrationsFolder } from './migrate.js';
import { retiredChainFolder } from './retired-chain.js';
import { useTempDir } from './temp-dirs-vitest.js';
import { createTestDb } from './testing.js';

const folder = useTempDir('edited-migrations');

type Journal = {
  entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[];
};

/** The app's migrations plus `0001_notes`, a small one after the baseline. */
async function migrationsWithNotes(): Promise<string> {
  await cp(migrationsFolder, folder.path, { recursive: true });
  const journalPath = join(folder.path, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as Journal;
  const last = journal.entries.at(-1)!;
  journal.entries.push({
    idx: last.idx + 1,
    version: last.version,
    when: last.when + 1000,
    tag: '0001_notes',
    breakpoints: true,
  });
  await writeFile(journalPath, JSON.stringify(journal));
  await writeFile(
    join(folder.path, '0001_notes.sql'),
    'CREATE TABLE notes (id char(26) PRIMARY KEY);\n',
  );
  return folder.path;
}

async function applyMigrations(db: Db, migrations: string): Promise<void> {
  await migrate(db, {
    migrationsFolder: migrations,
    migrationsSchema: 'public',
    migrationsTable: '__drizzle_migrations',
  });
}

/** Runs `use` on a database with nothing in it, not even the baseline, then drops it. */
async function withEmptyDatabase(use: (db: Db) => Promise<void>): Promise<void> {
  const serverUrl = new URL(process.env.RR_TEST_POSTGRES_URL!);
  serverUrl.pathname = '/postgres';
  const name = `rr_edited_migrations_${randomBytes(6).toString('hex')}`;
  const admin = new Client({ connectionString: serverUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
  const databaseUrl = new URL(serverUrl);
  databaseUrl.pathname = '/' + name;
  const db = createDb(databaseUrl.toString());
  try {
    await use(db);
  } finally {
    await db.$client.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
}

test('a migration edited after the database applied it is refused, by name', async () => {
  const { db, drop } = await createTestDb();
  try {
    const migrations = await migrationsWithNotes();
    await applyMigrations(db, migrations);
    await writeFile(
      join(migrations, '0001_notes.sql'),
      'CREATE TABLE notes (id char(26) PRIMARY KEY, body text);\n',
    );

    const check = assertNoEditedMigrations(db, migrations);

    await expect(check).rejects.toBeInstanceOf(EditedMigrationError);
    await expect(check).rejects.toThrow(/0001_notes changed after this database applied it/);
  } finally {
    await drop();
  }
});

test('migrations checked out with other line endings are not edits', async () => {
  const { db, drop } = await createTestDb();
  try {
    const migrations = await migrationsWithNotes();
    await applyMigrations(db, migrations);
    for (const tag of ['0000_baseline', '0001_notes']) {
      const path = join(migrations, `${tag}.sql`);
      const lineFeeds = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n');
      await writeFile(path, lineFeeds.replaceAll('\n', '\r\n'));
    }

    await expect(assertNoEditedMigrations(db, migrations)).resolves.toBeUndefined();
  } finally {
    await drop();
  }
});

test('an edited baseline is refused on a database that started at it', async () => {
  const { db, drop } = await createTestDb();
  try {
    const migrations = await migrationsWithNotes();
    const baselinePath = join(migrations, '0000_baseline.sql');
    await writeFile(baselinePath, (await readFile(baselinePath, 'utf8')) + '\n-- edited\n');

    await expect(assertNoEditedMigrations(db, migrations)).rejects.toThrow(/0000_baseline changed/);
  } finally {
    await drop();
  }
});

test('a database that ran the retired chain is not checked against the baseline', async () => {
  // Its row at the baseline's time is the retired 0017, whose hash is not the baseline's.
  await withEmptyDatabase(async (db) => {
    await applyMigrations(db, retiredChainFolder);

    await expect(assertNoEditedMigrations(db, migrationsFolder)).resolves.toBeUndefined();
  });
}, 60_000);

test('a new database has nothing to check', async () => {
  await withEmptyDatabase(async (db) => {
    await expect(assertNoEditedMigrations(db, migrationsFolder)).resolves.toBeUndefined();
  });
});
