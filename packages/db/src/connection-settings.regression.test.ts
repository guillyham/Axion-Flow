// Regression (2026-12-13): the GitHub run's load tests showed Todos os projetos at 731 ms for a
// manager and Todos os clientes past 30 s, against 26 ms and 115 ms on a developer machine. Linux
// builds of PostgreSQL (the CI's, and the production image's) have JIT on, which compiles any query
// the planner thinks costly before running it; the visibility predicates make a manager's and a
// member's list look costly enough, and compiling took longer than the query. The Windows test
// server has no JIT, so nothing here showed it. The app's own connections now turn it off, so
// every installation plans these short queries the same way, whatever its server's defaults.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { queryRows, type Db } from './client.js';
import { createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});

afterAll(async () => {
  await drop?.();
});

test("the app's connections never compile queries with JIT, whatever the server's default", async () => {
  const [setting] = await queryRows<{ jit: string }>(db, sql`SHOW jit`);

  expect(setting?.jit).toBe('off');
});

test("the app's connections still run in UTC", async () => {
  const [setting] = await queryRows<{ TimeZone: string }>(db, sql`SHOW timezone`);

  expect(setting?.TimeZone).toBe('UTC');
});
