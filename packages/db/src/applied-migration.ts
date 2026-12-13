// The last migration a database applied, by its name (`0023_backups`), for a backup's manifest
// (ruling R23): whoever restores the backup checks out a version whose migrations include it.
// Drizzle's table records each applied migration's journal time (`created_at`), not its name, so
// the name comes from this version's journal.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { migrationsFolder } from './migrate.js';

type JournalEntry = { tag: string; when: number };

/**
 * The name of the newest migration the database applied; `unknown (<time>)` when this version's
 * journal does not have it (a newer version migrated the database), null when none was applied.
 */
export async function lastAppliedMigration(
  db: Db,
  folder: string = migrationsFolder,
): Promise<string | null> {
  const table = await queryRows<{ name: string | null }>(
    db,
    sql`SELECT to_regclass('public.__drizzle_migrations')::text AS name`,
  );
  if (!table[0]?.name) return null;
  const [newest] = await queryRows<{ created_at: string | null }>(
    db,
    sql`SELECT max(created_at)::text AS created_at FROM public.__drizzle_migrations`,
  );
  if (!newest?.created_at) return null;

  const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
    entries: JournalEntry[];
  };
  const entry = journal.entries.find((candidate) => candidate.when === Number(newest.created_at));
  return entry?.tag ?? `unknown (${newest.created_at})`;
}
