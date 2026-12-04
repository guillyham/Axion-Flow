// Regression (load suite on main, 2026-12-04): the PGlite vector harness applied only migrations
// 0001 and 0002, so any command writing an event failed there with `column "automation_id" of
// relation "events" does not exist` (added by a later migration). It now applies every migration
// in the journal, so its schema is the one the app runs on.
import { readFile } from 'node:fs/promises';
import { createVectorTestDb } from './vector-testing.js';

type Journal = { entries: { tag: string }[] };

test('the vector harness has every migration, in the journal order', async () => {
  const journal = JSON.parse(
    await readFile(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8'),
  ) as Journal;
  const harness = await createVectorTestDb();
  try {
    expect(harness.appliedMigrations).toEqual(journal.entries.map((entry) => entry.tag));
  } finally {
    await harness.close();
  }
});

test('an event row as commands write it fits the harness’s events table', async () => {
  const harness = await createVectorTestDb();
  try {
    const result = await harness.pg.query<{ column_name: string }>(
      `select column_name from information_schema.columns
       where table_name = 'events' and column_name = 'automation_id'`,
    );
    expect(result.rows).toEqual([{ column_name: 'automation_id' }]);
  } finally {
    await harness.close();
  }
});
