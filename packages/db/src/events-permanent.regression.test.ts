// Regression (2026-12-07): the `events` table is the permanent history and the outbox, and only
// `dispatched_at` may ever change (docs/database.md), but nothing in the database held that: the
// documented runtime grants gave the app's role UPDATE and DELETE on every table, `events`
// included. Migration 0002_events_permanent refuses every other change for every role, and the
// documented grants leave the runtime role only what the worker needs.
import { randomBytes } from 'node:crypto';
import { newId } from '@rr/shared';
import { Client } from 'pg';
import { companies, events } from './schema/index.js';
import { createTestDb } from './testing.js';

let testDb: Awaited<ReturnType<typeof createTestDb>>;
const companyId = newId();
const runtimeRole = `rr_runtime_${randomBytes(4).toString('hex')}`;
const runtimePassword = `runtime-${randomBytes(12).toString('hex')}`;

/** Superuser statements on the server, for creating and dropping the test's runtime role. */
async function rootQuery(statement: string) {
  const connection = new Client({ connectionString: process.env.RR_TEST_POSTGRES_URL! });
  await connection.connect();
  try {
    await connection.query(statement);
  } finally {
    await connection.end();
  }
}

/** One stored event, not yet dispatched; returns its id. */
async function storeEvent(): Promise<string> {
  const id = newId();
  await testDb.db.insert(events).values({
    id,
    companyId,
    type: 'client.created',
    entityType: 'client',
    entityId: newId(),
    actorType: 'system',
    actorId: 'system',
    payload: { after: { name: 'Cliente Fluxo', isActive: true } },
    occurredAt: new Date('2026-12-07T10:00:00.000Z'),
  });
  return id;
}

const PERMANENT = { code: '23001', message: expect.stringMatching(/permanent history/) };

beforeAll(async () => {
  testDb = await createTestDb();
  await testDb.db
    .insert(companies)
    .values({ id: companyId, name: 'Agência Fluxo', timezone: 'America/Sao_Paulo' });
});

afterAll(async () => {
  await testDb.db.$client.query(`DROP OWNED BY "${runtimeRole}"`).catch(() => {});
  await rootQuery(`DROP ROLE IF EXISTS "${runtimeRole}"`);
  await testDb?.drop();
});

describe('the database keeps events permanent, whoever writes', () => {
  test('setting dispatched_at, as the outbox does, is allowed', async () => {
    const id = await storeEvent();

    await testDb.db.$client.query(
      `UPDATE events SET dispatched_at = '2026-12-07T10:01:00Z' WHERE id = $1`,
      [id],
    );

    const { rows } = await testDb.db.$client.query('SELECT dispatched_at FROM events WHERE id=$1', [
      id,
    ]);
    expect(rows[0].dispatched_at).toEqual(new Date('2026-12-07T10:01:00.000Z'));
  });

  test.each([
    ['the payload', `UPDATE events SET payload = '{"after":{"name":"Outro"}}' WHERE id = $1`],
    ['the type', `UPDATE events SET type = 'client.deleted' WHERE id = $1`],
    ['the actor', `UPDATE events SET actor_id = 'someone-else' WHERE id = $1`],
    ['when it happened', `UPDATE events SET occurred_at = now() WHERE id = $1`],
    [
      'the payload together with dispatched_at',
      `UPDATE events SET dispatched_at = now(), payload = '{}' WHERE id = $1`,
    ],
  ])('changing %s is refused', async (_what, statement) => {
    const id = await storeEvent();

    await expect(testDb.db.$client.query(statement, [id])).rejects.toMatchObject(PERMANENT);
  });

  test('deleting an event is refused', async () => {
    const id = await storeEvent();

    await expect(
      testDb.db.$client.query('DELETE FROM events WHERE id = $1', [id]),
    ).rejects.toMatchObject(PERMANENT);
    const { rowCount } = await testDb.db.$client.query('SELECT 1 FROM events WHERE id=$1', [id]);
    expect(rowCount).toBe(1);
  });

  test('emptying the table is refused', async () => {
    await storeEvent();

    await expect(testDb.db.$client.query('TRUNCATE events CASCADE')).rejects.toMatchObject(
      PERMANENT,
    );
  });
});

describe('a runtime role with the grants of docs/deployment.md', () => {
  let runtime: Client;

  beforeAll(async () => {
    await rootQuery(`CREATE ROLE "${runtimeRole}" LOGIN PASSWORD '${runtimePassword}'`);
    // The grants docs/deployment.md ("Initial setup") gives `rr`, with `rr` renamed.
    const database = new URL(testDb.url).pathname.slice(1);
    for (const statement of [
      `GRANT CONNECT ON DATABASE "${database}" TO "${runtimeRole}"`,
      `GRANT USAGE ON SCHEMA public TO "${runtimeRole}"`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${runtimeRole}"`,
      `REVOKE UPDATE, DELETE ON events FROM "${runtimeRole}"`,
      `GRANT UPDATE (dispatched_at) ON events TO "${runtimeRole}"`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${runtimeRole}"`,
      `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO "${runtimeRole}"`,
    ])
      await testDb.db.$client.query(statement);
    const url = new URL(testDb.url);
    url.username = runtimeRole;
    url.password = runtimePassword;
    runtime = new Client({ connectionString: url.toString() });
    await runtime.connect();
  });

  afterAll(async () => {
    await runtime?.end();
  });

  test('claims and dispatches an event the way the worker does', async () => {
    const id = await storeEvent();

    await runtime.query('BEGIN');
    try {
      const claimed = await runtime.query(
        'SELECT id FROM events WHERE id = $1 AND dispatched_at IS NULL FOR NO KEY UPDATE SKIP LOCKED',
        [id],
      );
      expect(claimed.rowCount).toBe(1);
      await runtime.query(
        'UPDATE events SET dispatched_at = now() WHERE id = $1 AND dispatched_at IS NULL',
        [id],
      );
      await runtime.query('COMMIT');
    } catch (error) {
      await runtime.query('ROLLBACK');
      throw error;
    }

    const { rows } = await runtime.query('SELECT dispatched_at FROM events WHERE id = $1', [id]);
    expect(rows[0].dispatched_at).not.toBeNull();
  });

  test('cannot delete events, change their columns or empty the table', async () => {
    const id = await storeEvent();

    for (const statement of [
      'DELETE FROM events WHERE id = $1',
      `UPDATE events SET payload = '{}' WHERE id = $1`,
    ]) {
      await expect(runtime.query(statement, [id]), statement).rejects.toMatchObject({
        code: '42501',
      });
    }
    await expect(runtime.query('TRUNCATE events')).rejects.toMatchObject({ code: '42501' });
  });

  test('still writes the other tables', async () => {
    await expect(
      runtime.query("UPDATE companies SET name = 'Agência Fluxo' WHERE id = $1", [companyId]),
    ).resolves.toMatchObject({ rowCount: 1 });
  });
});
