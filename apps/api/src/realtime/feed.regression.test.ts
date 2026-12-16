// The live feed after very many events at once, as when a backup with a long history is restored on
// a new server: reading them all together ran the api out of memory (local install, 2026-12-16).
import { createTestDb } from '@rr/db/testing';
import { sql } from 'drizzle-orm';
import { expect, test, vi } from 'vitest';
import { seedCompany } from '../test/helpers.js';
import { createPollingEventFeed } from './feed.js';

test('delivers thousands of new events in order, reading a bounded number at a time', async () => {
  const testDb = await createTestDb();
  const feed = createPollingEventFeed(testDb.db, { pollMs: 5 });
  try {
    const { company } = await seedCompany(testDb.db);
    await feed.started;
    const seen: number[] = [];
    feed.subscribe((event) => seen.push(event.seq));
    const query = vi.spyOn(testDb.db.$client, 'query');

    await testDb.db.execute(sql`
      INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id, payload, occurred_at)
      SELECT upper(substr(md5(n::text), 1, 26)), ${company.id}, 'task.updated', 'task',
        upper(substr(md5('t' || n), 1, 26)), 'system', 'system', '{}', now()
      FROM generate_series(1, 7000) n`);
    await vi.waitFor(() => expect(seen.length).toBeGreaterThanOrEqual(7000), 20_000);

    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(new Set(seen).size).toBe(seen.length);
    const answers = await Promise.all(query.mock.results.map(({ value }) => value as unknown));
    const rowsRead = answers.map((answer) => (answer as { rows?: unknown[] }).rows?.length ?? 0);
    expect(Math.max(...rowsRead)).toBeLessThanOrEqual(2000);
  } finally {
    await feed.close();
    await testDb.drop();
  }
}, 40_000);
