// Regression (owner, 2026-12-14: "on a cold browser a page takes a long time, as if we were
// opening a new connection"). The pool closed every connection after 10 s without queries, so
// with few people working the next page found none open: each of its parallel requests opened
// one (25-70 ms on production) and ran its first queries on empty caches (about 65 ms more). The
// long-running services (API, worker, questions) now keep theirs open and open them at start.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  createDb,
  openConnections,
  queryRows,
  SERVICE_IDLE_TIMEOUT_MS,
  type Db,
} from './client.js';
import { createTestDb } from './testing.js';

let url: string;
let drop: () => Promise<void>;
const pools: Db[] = [];

beforeAll(async () => {
  ({ url, drop } = await createTestDb());
});

afterAll(async () => {
  for (const pool of pools) await pool.$client.end();
  await drop?.();
});

function pool(options: Parameters<typeof createDb>[1]): Db {
  const db = createDb(url, options);
  pools.push(db);
  return db;
}

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

test("a service's connections stay open while it waits for the next request", async () => {
  expect(SERVICE_IDLE_TIMEOUT_MS).toBeGreaterThanOrEqual(10 * 60_000);
  const service = pool({ idleTimeoutMs: SERVICE_IDLE_TIMEOUT_MS });
  const shortLived = pool({ idleTimeoutMs: 100 });
  await queryRows(service, sql`select 1`);
  await queryRows(shortLived, sql`select 1`);

  await pause(400);

  expect(service.$client.totalCount).toBe(1);
  expect(shortLived.$client.totalCount).toBe(0);
});

test('a service opens its connections before the first request needs them', async () => {
  const service = pool({ maxConnections: 4, idleTimeoutMs: SERVICE_IDLE_TIMEOUT_MS });

  await openConnections(service);

  expect(service.$client.totalCount).toBe(4);
  expect(service.$client.idleCount).toBe(4);
});
