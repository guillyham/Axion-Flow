// Test-only PG17/PGlite vector harness. Native PG remains the concurrency/ICU authority.
//
// It applies every migration in the journal, in order, so its schema is the app's: applying only
// the first two left later columns out (`events.automation_id`), and every command failed here
// (load suite on main, 2026-12-04). PGlite cannot run two things a migration may do, so those
// statements are adapted or skipped, as the native suite still proves them.
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { drizzle } from 'drizzle-orm/pglite';
import type { Db } from './client.js';
import * as schema from './schema/index.js';

type Journal = { entries: { tag: string }[] };

const MIGRATIONS = new URL('../migrations/', import.meta.url);

/** The migrations' tags in the order the migrator applies them. */
async function journalTags(): Promise<string[]> {
  const journal = JSON.parse(
    await readFile(new URL('meta/_journal.json', MIGRATIONS), 'utf8'),
  ) as Journal;
  return journal.entries.map((entry) => entry.tag);
}

/**
 * One migration's statements as PGlite can run them. PGlite lacks ICU, so the case- and
 * accent-folding collation becomes a plain C one (fixtures use exact IDs and simple names; never
 * claim ICU proof here). Its database ACL catalog is broken, so the REVOKE on the public schema is
 * left out; the native suite checks the grants.
 */
function forPglite(sql: string): string[] {
  const adapted = sql.replace(
    "CREATE COLLATION rr_ci (provider = icu, locale = 'und-u-ks-level1', deterministic = false);",
    'CREATE COLLATION rr_ci FROM "C";',
  );
  return adapted
    .split('--> statement-breakpoint')
    .filter((statement) => statement.trim() !== '')
    .filter((statement) => !statement.includes('REVOKE CREATE ON SCHEMA public'));
}

/**
 * In one transaction, as the migrator runs them: a migration may use a temporary table that goes at
 * its commit (0021_chain_rules_reach_existing_tasks).
 */
async function applyMigration(pg: PGlite, tag: string): Promise<void> {
  const sql = await readFile(new URL(`${tag}.sql`, MIGRATIONS), 'utf8');
  await pg.transaction(async (tx) => {
    for (const [index, statement] of forPglite(sql).entries()) {
      try {
        await tx.exec(statement);
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'failed';
        throw new Error(`Vector fixture ${tag} statement ${index}: ${reason}`);
      }
    }
  });
}

export async function createVectorTestDb() {
  const pg = new PGlite({ extensions: { vector, unaccent, pg_trgm } });
  try {
    await pg.exec('CREATE EXTENSION vector');
    const appliedMigrations: string[] = [];
    for (const tag of await journalTags()) {
      await applyMigration(pg, tag);
      appliedMigrations.push(tag);
    }
    const db = drizzle(pg, { schema }) as unknown as Db;
    return { pg, db, appliedMigrations, close: () => pg.close() };
  } catch (error) {
    await pg.close();
    throw error;
  }
}
