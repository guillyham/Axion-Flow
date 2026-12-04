import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb, type Db } from './client.js';
import { assertNoEditedMigrations } from './edited-migrations.js';
import { finishRetiredChain } from './retired-chain.js';
import { assertServerSupported } from './server-check.js';

// packages/db/migrations: 0000_baseline.sql, then SQL drafted by
// `pnpm --filter @rr/db drizzle-kit generate`, committed.
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

/**
 * Brings the database up to date. Safe to run again: applied migrations are skipped.
 * PostgreSQL 17 or newer. A new database starts at the baseline, which installs ICU, text-search
 * extensions, every table, functions and report views. A database created before the 2026-12-04
 * squash first finishes the retired chain it started on (retired-chain.ts). A database that
 * applied a migration whose file changed since is refused (edited-migrations.ts).
 */
export async function runMigrations(db: Db): Promise<void> {
  await assertServerSupported(db);
  await assertNoEditedMigrations(db, migrationsFolder);
  await finishRetiredChain(db);

  await migrate(db, {
    migrationsFolder,
    migrationsSchema: 'public',
    migrationsTable: '__drizzle_migrations',
  });
}

// CLI: pnpm --filter @rr/db migrate   (reads DATABASE_URL)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required, like postgresql://user:password@host:5432/rr');
    process.exit(1);
  }
  const db = createDb(url);
  try {
    await runMigrations(db);
    console.log('Migrations applied.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await db.$client.end();
  }
}
