// The readable layer of Relatórios › Personalizados (0000_baseline.sql, docs/database.md):
// `report_custom_reports`, one row per saved report, and `report_custom_report_runs`, one row per
// run, read the way a spreadsheet reads them, as plain values.
import { newId } from '@rr/shared';
import type { Client as Connection, QueryResultRow as RowDataPacket } from 'pg';
import { reportTestClient } from './report-test-client.js';
import type { Db } from './client.js';
import { companies, customReportRuns, customReports, users } from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;
/** Reads dates as text, like a spreadsheet does (report-test-client.ts). */
let reader: Connection;

const ids = { company: newId(), ana: newId(), bruno: newId(), report: newId() };
const sqlText = 'SELECT name FROM report_people';

beforeAll(async () => {
  const testDb = await createTestDb();
  ({ db, drop } = testDb);
  reader = await reportTestClient(testDb.url);
  await db
    .insert(companies)
    .values({ id: ids.company, name: 'Agência Fluxo', timezone: 'America/Sao_Paulo' });
  for (const [id, username, name] of [
    [ids.ana, 'ana', 'Ana Souza'],
    [ids.bruno, 'bruno', 'Bruno Lima'],
  ] as const) {
    await db.insert(users).values({
      id,
      companyId: ids.company,
      username,
      name,
      role: 'admin',
      profileId: await builtInProfileIdFor(db, ids.company, 'admin'),
      passwordHash: 'not-a-real-hash',
    });
  }
  await db.insert(customReports).values({
    id: ids.report,
    companyId: ids.company,
    name: 'Pessoas ativas',
    description: 'Quem está na empresa',
    sqlText,
    createdBy: ids.ana,
    updatedBy: ids.bruno,
    createdAt: new Date('2026-12-04T13:00:00.000Z'),
    updatedAt: new Date('2026-12-04T14:00:00.000Z'),
  });
  await db.insert(customReportRuns).values([
    {
      companyId: ids.company,
      reportId: ids.report,
      reportName: 'Pessoas ativas',
      sqlText,
      isTest: false,
      ranBy: ids.bruno,
      ranAt: new Date('2026-12-04T15:00:00.000Z'),
      outcome: 'succeeded',
      rowCount: 2,
      isTruncated: false,
      durationMilliseconds: 1250,
    },
    {
      companyId: ids.company,
      reportId: null,
      reportName: null,
      sqlText: 'SELECT pg_sleep(60)',
      isTest: true,
      ranBy: ids.ana,
      ranAt: new Date('2026-12-04T16:00:00.000Z'),
      outcome: 'timed_out',
      rowCount: 0,
      isTruncated: false,
      durationMilliseconds: 30_000,
    },
  ]);
});

afterAll(async () => {
  await reader.end();
  await drop();
});

test('a saved report reads with its authors by name, local times and how often it ran', async () => {
  const { rows } = await reader.query<RowDataPacket>(
    'SELECT * FROM report_custom_reports WHERE report_id = $1',
    [ids.report],
  );

  expect(rows).toEqual([
    {
      company: 'Agência Fluxo',
      report: 'Pessoas ativas',
      description: 'Quem está na empresa',
      sql: sqlText,
      created_by: 'Ana Souza',
      updated_by: 'Bruno Lima',
      created_at: '2026-12-04 10:00:00.000',
      updated_at: '2026-12-04 11:00:00.000',
      run_count: 1,
      last_ran_at: '2026-12-04 12:00:00.000',
      report_id: ids.report,
      company_id: ids.company,
    },
  ]);
});

test('each run reads as who ran which report, how it ended, its rows and seconds', async () => {
  const { rows } = await reader.query<RowDataPacket>(
    'SELECT report, is_test, ran_by, ran_at, outcome, row_count, is_truncated, duration_seconds FROM report_custom_report_runs ORDER BY ran_at',
  );

  expect(rows).toEqual([
    {
      report: 'Pessoas ativas',
      is_test: 'Não',
      ran_by: 'Bruno Lima',
      ran_at: '2026-12-04 12:00:00.000',
      outcome: 'Concluído',
      row_count: 2,
      is_truncated: 'Não',
      duration_seconds: '1.250',
    },
    {
      report: 'Teste sem salvar',
      is_test: 'Sim',
      ran_by: 'Ana Souza',
      ran_at: '2026-12-04 13:00:00.000',
      outcome: 'Tempo esgotado',
      row_count: 0,
      is_truncated: 'Não',
      duration_seconds: '30.000',
    },
  ]);
});
