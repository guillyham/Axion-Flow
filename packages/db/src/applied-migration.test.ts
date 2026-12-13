// The last migration a database applied, by its name, as a backup's manifest records it (ruling
// R23): whoever restores the backup checks out a version whose migrations include it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Db } from './client.js';
import { lastAppliedMigration } from './applied-migration.js';
import { migrationsFolder } from './migrate.js';
import { createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});

afterAll(async () => {
  await drop();
});

test('a migrated database names the journal’s last migration', async () => {
  const journal = JSON.parse(
    readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: { tag: string }[] };

  expect(await lastAppliedMigration(db)).toBe(journal.entries.at(-1)!.tag);
});

test('a migration this version does not know is named by its time, not taken for another', async () => {
  // A database migrated by a newer version than the one reading it.
  await db.execute(
    sql`INSERT INTO public.__drizzle_migrations (hash, created_at) VALUES ('newer', 99999999999999)`,
  );
  try {
    expect(await lastAppliedMigration(db)).toBe('unknown (99999999999999)');
  } finally {
    await db.execute(sql`DELETE FROM public.__drizzle_migrations WHERE hash = 'newer'`);
  }
});
