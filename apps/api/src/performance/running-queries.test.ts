import { createTestDb } from '@rr/db/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { readRunningQueries } from './running-queries.js';

let testDb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  testDb = await createTestDb();
});
afterAll(() => testDb?.drop());

test('a save stuck behind another is seen with what it waits for, without its values', async () => {
  const { db } = testDb;
  await db.execute(sql`create table slow_thing (id int primary key, name text)`);
  await db.execute(sql`insert into slow_thing values (1, 'antes')`);

  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hasLock = () => {};
  const locked = new Promise<void>((resolve) => {
    hasLock = resolve;
  });
  const first = db.transaction(async (tx) => {
    await tx.execute(sql`select * from slow_thing where id = 1 for update`);
    hasLock();
    await held;
  });
  await locked;
  // `then` starts it: a Drizzle query runs only once someone waits for it.
  const second = db
    .execute(sql`update slow_thing set name = ${'segredo'} where id = 1`)
    .then(() => undefined);

  try {
    await expect
      .poll(() => readRunningQueries(db), { timeout: 10_000, interval: 300 })
      .toContainEqual({
        seconds: expect.any(Number),
        waitingFor: expect.stringMatching(/^Lock: /),
        query: 'update slow_thing set name = $1 where id = 1',
      });
  } finally {
    release();
    await Promise.all([first, second]);
  }
});
