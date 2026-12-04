// The readable layer of the error registry (migration 0026, docs/database.md): `report_errors`,
// one row per distinct error, read the way a spreadsheet reads it, as plain values.
import { newId } from '@rr/shared';
import type { Client as Connection, QueryResultRow as RowDataPacket } from 'pg';
import { reportTestClient } from './report-test-client.js';
import type { Db } from './client.js';
import { companies, errorGroups } from './schema/index.js';
import { createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;
/** Reads dates as text, like a spreadsheet does (report-test-client.ts). */
let reader: Connection;

const ids = { company: newId(), serverError: newId(), report: newId() };

beforeAll(async () => {
  const testDb = await createTestDb();
  ({ db, drop } = testDb);
  reader = await reportTestClient(testDb.url);
  await db
    .insert(companies)
    .values({ id: ids.company, name: 'Agência Fluxo', timezone: 'America/Sao_Paulo' });
  await db.insert(errorGroups).values([
    {
      id: ids.serverError,
      companyId: ids.company,
      fingerprint: 'a'.repeat(64),
      kind: 'server_error',
      message: 'Failed query: select 1',
      topFrame: 'readTask (file:///app/tasks.js:10:5)',
      route: '/api/v1/tasks/:number',
      status: 'resolved',
      firstSeenAt: new Date('2026-11-28T13:00:00.000Z'),
      lastSeenAt: new Date('2026-11-29T02:30:00.000Z'),
      occurrenceCount: 7,
      userCount: 3,
    },
    {
      id: ids.report,
      companyId: ids.company,
      fingerprint: 'b'.repeat(64),
      kind: 'manual_report',
      message: 'O quadro não carrega',
      route: '/boards/:id',
      firstSeenAt: new Date('2026-11-29T12:00:00.000Z'),
      lastSeenAt: new Date('2026-11-29T12:00:00.000Z'),
      occurrenceCount: 1,
      userCount: 1,
    },
  ]);
});

afterAll(async () => {
  await reader.end();
  await drop();
});

async function rowOf(groupId: string) {
  const { rows: rows } = await reader.query<RowDataPacket>(
    'SELECT * FROM report_errors WHERE error_group_id = $1',
    [groupId],
  );
  return { ...rows[0] };
}

test('one row per distinct error, with readable kind and status and times in the company zone', async () => {
  expect(await rowOf(ids.serverError)).toEqual({
    error_message: 'Failed query: select 1',
    kind: 'Erro no servidor',
    route: '/api/v1/tasks/:number',
    status: 'Resolvido',
    first_seen_at: '2026-11-28 10:00:00.000',
    last_seen_at: '2026-11-28 23:30:00.000',
    occurrence_count: 7,
    user_count: 3,
    top_frame: 'readTask (file:///app/tasks.js:10:5)',
    company_name: 'Agência Fluxo',
    error_group_id: ids.serverError,
    company_id: ids.company,
  });
});

test('a problem a person reported reads as such, and a new group as open', async () => {
  expect(await rowOf(ids.report)).toMatchObject({
    kind: 'Problema relatado',
    status: 'Aberto',
    top_frame: null,
  });
});
