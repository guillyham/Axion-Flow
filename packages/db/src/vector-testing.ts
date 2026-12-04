// Test-only PG17/PGlite vector harness. Native PG remains the concurrency/ICU authority.
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { drizzle } from 'drizzle-orm/pglite';
import type { Db } from './client.js';
import * as schema from './schema/index.js';
export async function createVectorTestDb() {
  const pg = new PGlite({ extensions: { vector, unaccent, pg_trgm } });
  // PGlite lacks ICU; test fixtures use exact IDs and simple names. Never claim ICU proof here.
  const baseline = (
    await readFile(new URL('../migrations/0001_baseline.sql', import.meta.url), 'utf8')
  ).replace(
    "CREATE COLLATION rr_ci (provider = icu, locale = 'und-u-ks-level1', deterministic = false);",
    'CREATE COLLATION rr_ci FROM "C";',
  );
  try {
    await pg.exec('CREATE EXTENSION vector');
    for (const [index, statement] of baseline.split('--> statement-breakpoint').entries()) {
      if (!statement.trim() || statement.includes('REVOKE CREATE ON SCHEMA public')) continue; // PGlite database ACL catalog bug; native suite checks ACLs.
      try {
        await pg.exec(statement);
      } catch (error) {
        throw new Error(
          `Vector fixture baseline statement ${index}: ${error instanceof Error ? error.message : 'failed'}`,
        );
      }
    }
    await pg.exec(
      await readFile(new URL('../migrations/0002_task_search.sql', import.meta.url), 'utf8'),
    );
    const db = drizzle(pg, { schema }) as unknown as Db;
    return { pg, db, close: () => pg.close() };
  } catch (error) {
    await pg.close();
    throw error;
  }
}
