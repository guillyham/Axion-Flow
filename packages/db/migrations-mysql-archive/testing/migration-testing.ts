// For migration tests: a database left at an older migration, to fill with rows the way a real
// installation would have them, before running the migrations that come after.
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newId } from '@rr/shared';
import { migrate } from 'drizzle-orm/mysql2/migrator';
import mysql from 'mysql2/promise';
import { createDb, type Db } from './client.js';
import { migrationsFolder } from './migrate.js';
import { withTempDir, type TempDirOptions } from './temp-dirs.js';

/**
 * Runs `use` with a temporary copy of the migrations folder that stops at `lastTag`, so a
 * database can be left there. The copy is removed however `use` ends.
 */
export function withMigrationsUpTo<T>(
  lastTag: string,
  use: (folder: string) => Promise<T>,
  options: TempDirOptions = {},
): Promise<T> {
  return withTempDir(
    'migrations',
    async (folder) => {
      cpSync(migrationsFolder, folder, { recursive: true });
      const journalPath = join(folder, 'meta', '_journal.json');
      const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
      const lastIndex = journal.entries.findIndex(
        (entry: { tag: string }) => entry.tag === lastTag,
      );
      if (lastIndex < 0) throw new Error(`No migration ${lastTag}`);
      journal.entries = journal.entries.slice(0, lastIndex + 1);
      writeFileSync(journalPath, JSON.stringify(journal));
      return use(folder);
    },
    options,
  );
}

/** Runs the migrations on `db` up to and including `lastTag`, and no further. */
export function migrateUpTo(db: Db, lastTag: string): Promise<void> {
  return withMigrationsUpTo(lastTag, (folder) => migrate(db, { migrationsFolder: folder }));
}

async function onServer(statement: string): Promise<void> {
  const connection = await mysql.createConnection({ uri: process.env.RR_TEST_MYSQL_URL! });
  try {
    await connection.query(statement);
  } finally {
    await connection.end();
  }
}

/**
 * A new database on the test server, migrated up to and including `lastTag`. `drop()` closes
 * the pool and removes the database.
 */
export async function databaseAtMigration(
  lastTag: string,
): Promise<{ db: Db; drop(): Promise<void> }> {
  const name = `rr_migration_${newId().toLowerCase()}`;
  await onServer(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  const url = new URL(process.env.RR_TEST_MYSQL_URL!);
  url.pathname = `/${name}`;
  const db = createDb(url.toString());
  await migrateUpTo(db, lastTag);
  return {
    db,
    async drop() {
      await db.$client.end();
      await onServer(`DROP DATABASE IF EXISTS \`${name}\``);
    },
  };
}
