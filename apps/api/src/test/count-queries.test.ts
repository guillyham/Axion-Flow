// The counter the "same queries whatever the size" tests trust: it counts what the action asks the
// database, and nothing that something else asks meanwhile (the live relay's polls did, 2026-12-10).
import { companies, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { setTimeout as pause } from 'node:timers/promises';
import { countQueries } from './count-queries.js';

let db: Db;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});

afterAll(async () => {
  await drop?.();
});

const ask = () => db.select({ id: companies.id }).from(companies);

test('counts each statement of the action, also after it waited', async () => {
  const count = await countQueries(db, async () => {
    await ask();
    await pause(20);
    await Promise.all([ask(), ask()]);
  });

  expect(count).toBe(3);
});

test('leaves out what something else asks while the action runs', async () => {
  let asked = 0;
  const poll = setInterval(() => {
    asked++;
    void ask().execute();
  }, 5);

  const count = await countQueries(db, async () => {
    await ask();
    await pause(60);
  });
  clearInterval(poll);

  expect(asked).toBeGreaterThan(0);
  expect(count).toBe(1);
});

test('counts an action that is only a query, not yet started', async () => {
  expect(await countQueries(db, () => ask().execute())).toBe(1);
});
