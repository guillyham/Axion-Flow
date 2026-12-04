// The retired migration chain (0001_baseline … 0017_custom_reports), squashed on 2026-12-04 into
// migrations/0000_baseline.sql, which builds the same schema in one step. Databases created
// before the squash recorded the old chain in __drizzle_migrations; this module finishes that
// chain for a database stopped partway, so the baseline then finds it complete and skips itself.
// See docs/development.md, "Migrations".
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { queryRows, type Db } from './client.js';

export const retiredChainFolder = fileURLToPath(
  new URL('../migrations-retired-chain', import.meta.url),
);

type Journal = { entries: { tag: string; when: number }[] };

/**
 * The journal time of the retired chain's last migration. The baseline carries the same time,
 * so Drizzle's migrator, which applies only migrations later than the last one a database has,
 * skips the baseline on a database that finished the retired chain.
 */
export function retiredChainEnd(): number {
  const journal = JSON.parse(
    readFileSync(`${retiredChainFolder}/meta/_journal.json`, 'utf8'),
  ) as Journal;
  return journal.entries.at(-1)!.when;
}

/** The journal time of the last migration this database applied, or null for a new database. */
async function lastAppliedMigrationTime(db: Db): Promise<number | null> {
  const table = await queryRows<{ name: string | null }>(
    db,
    sql`SELECT to_regclass('public.__drizzle_migrations')::text AS name`,
  );
  if (!table[0]?.name) return null;
  const last = await queryRows<{ created_at: string | null }>(
    db,
    sql`SELECT max(created_at)::text AS created_at FROM public.__drizzle_migrations`,
  );
  const createdAt = last[0]?.created_at;
  return createdAt ? Number(createdAt) : null;
}

/**
 * Applies the rest of the retired chain to a database that started on it and stopped before its
 * end (for example at 0010_planned_targets). Nothing is applied twice: Drizzle skips the retired
 * migrations the database already has. A new database, or one that finished the chain, is left
 * alone. Returns whether anything ran.
 */
export async function finishRetiredChain(db: Db): Promise<boolean> {
  const lastApplied = await lastAppliedMigrationTime(db);
  if (lastApplied === null || lastApplied >= retiredChainEnd()) return false;

  await migrate(db, {
    migrationsFolder: retiredChainFolder,
    migrationsSchema: 'public',
    migrationsTable: '__drizzle_migrations',
  });
  return true;
}
