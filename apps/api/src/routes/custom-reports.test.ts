// Relatórios › Personalizados through the API, on a throwaway database with the reporting role
// made as an installation makes it (`pnpm report-reader`): saving, Testar, Executar, downloads,
// who may use them, the run log and what PostgreSQL refuses.
import { randomBytes } from 'node:crypto';
import ExcelJS from 'exceljs';
import {
  customReportRuns,
  events,
  permissionProfileGrants,
  setUpReportReader,
  users,
} from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { executeCommand } from '../commands/bus.js';
import { createCompany, systemActor } from '../commands/companies.js';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let app: TestApp;
let admin: TestUser;
let adminCookie: string;
let managerCookie: string;
let manager: TestUser;
const readerRole = `rr_reader_${randomBytes(4).toString('hex')}`;
const readerPassword = `reader-${randomBytes(12).toString('hex')}`;

function readerUrl() {
  const url = new URL(testDb.url);
  url.username = readerRole;
  url.password = readerPassword;
  return url.toString();
}

async function call(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
  cookie = adminCookie,
) {
  return app.app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload });
}

async function saved(name: string, sql: string, description = '') {
  const response = await call('POST', '/reports/custom', { name, description, sql });
  expect(response.statusCode, response.body).toBe(201);
  return response.json() as { id: string; name: string; sql: string };
}

async function runsOf(reportId: string | null) {
  return app.db
    .select()
    .from(customReportRuns)
    .where(
      reportId === null
        ? eq(customReportRuns.isTest, true)
        : eq(customReportRuns.reportId, reportId),
    );
}

beforeAll(async () => {
  testDb = await createTestDb();
  await setUpReportReader({ databaseUrl: testDb.url, password: readerPassword, user: readerRole });
  app = await buildTestApp({
    db: testDb.db,
    reportReaderDatabaseUrl: readerUrl(),
    customReportTimeoutMilliseconds: 1500,
  });
  ({ admin } = await seedCompany(app.db));
  manager = await createTestUser(app.db, admin, { role: 'manager', name: 'Gil Gestor' });
  adminCookie = await loginAs(app.app, admin);
  managerCookie = await loginAs(app.app, manager);
});

afterAll(async () => {
  await app?.close();
  // Roles belong to the whole server, not the test database: this one goes with its grants.
  await testDb.db.$client.query(`DROP OWNED BY "${readerRole}"`);
  await testDb.db.$client.query(`DROP ROLE IF EXISTS "${readerRole}"`);
  await testDb.drop();
});

test('a saved report runs a SELECT on a view and shows its rows', async () => {
  const report = await saved(
    'Pessoas',
    'SELECT name, role FROM report_people ORDER BY name',
    'Todos',
  );

  const response = await call('POST', `/reports/custom/${report.id}/run`);

  expect(response.statusCode, response.body).toBe(200);
  expect(response.json()).toMatchObject({
    columns: [
      { name: 'name', kind: 'text' },
      { name: 'role', kind: 'text' },
    ],
    rows: [
      ['Ana Admin', expect.any(String)],
      ['Gil Gestor', expect.any(String)],
      expect.anything(),
    ],
    rowCount: 3,
    rowLimit: 10_000,
    isTruncated: false,
  });
});

test('the list shows saved reports without their SQL, and that the server is ready', async () => {
  await saved('Lista', 'SELECT 1 AS um');

  const response = await call('GET', '/reports/custom');

  expect(response.statusCode, response.body).toBe(200);
  const list = response.json();
  expect(list.availability).toBe('ready');
  const item = list.items.find((each: { name: string }) => each.name === 'Lista');
  expect(item).toMatchObject({
    createdBy: { name: 'Ana Admin' },
    updatedBy: { name: 'Ana Admin' },
  });
  expect(item).not.toHaveProperty('sql');
});

test('Testar runs SQL that is not saved and shows only the first rows', async () => {
  const response = await call('POST', '/reports/custom/test', {
    sql: 'SELECT n FROM generate_series(1, 500) AS n',
  });

  expect(response.statusCode, response.body).toBe(200);
  expect(response.json()).toMatchObject({ rowCount: 100, rowLimit: 100, isTruncated: true });
});

test.each([
  [
    'INSERT',
    "INSERT INTO companies (id, name, timezone) VALUES ('x', 'x', 'UTC')",
    'not_one_select',
  ],
  ['UPDATE', "UPDATE report_people SET name = 'X'", 'not_one_select'],
  ['DELETE', 'DELETE FROM report_tasks', 'not_one_select'],
  ['DDL', 'CREATE TABLE notes (id int)', 'not_one_select'],
  ['two statements', 'SELECT 1; SELECT 2', 'not_one_select'],
  ['a WITH that deletes', 'WITH gone AS (DELETE FROM tasks RETURNING id) SELECT 1', 'writes_data'],
])('%s is refused before it runs or is saved', async (_kind, sql, reason) => {
  const tested = await call('POST', '/reports/custom/test', { sql });
  const savedAs = await call('POST', '/reports/custom', { name: 'Recusado', sql });

  for (const response of [tested, savedAs]) {
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json().error).toMatchObject({
      code: 'custom_report_sql_refused',
      details: { reason },
    });
  }
});

test('SQL the database refuses comes back in its own words, without connection details', async () => {
  const response = await call('POST', '/reports/custom/test', {
    sql: 'SELECT password_hash FROM users',
  });

  expect(response.statusCode, response.body).toBe(422);
  const error = response.json().error;
  expect(error.code).toBe('report_query_failed');
  expect(error.details.message.length).toBeGreaterThan(0);
  expect(response.body).not.toMatch(/at .*\.ts:\d+|postgres(ql)?:\/\/|reader-/);
});

test('changing a saved report to SQL that is not one SELECT is refused', async () => {
  const report = await saved('Fica como está', 'SELECT 1');

  const response = await call('PATCH', `/reports/custom/${report.id}`, {
    sql: 'DELETE FROM report_tasks',
  });

  expect(response.statusCode, response.body).toBe(422);
  expect((await call('GET', `/reports/custom/${report.id}`)).json().sql).toBe('SELECT 1');
});

const peopleByName = `SELECT name FROM report_people
WHERE name IN ('Ana Admin') AND lower(name) <> 'ninguém' AND username COLLATE "C" ILIKE '%'
ORDER BY name`;

test('the filter screen comes from the WHERE, with the view values as choices', async () => {
  const report = await saved('Pessoas por nome', peopleByName);

  const response = await call('GET', `/reports/custom/${report.id}/filters`);

  expect(response.statusCode, response.body).toBe(200);
  expect(response.json()).toEqual({
    filters: [
      {
        id: 'f1',
        kind: 'multiple',
        column: 'name',
        defaultValue: ['Ana Admin'],
        options: expect.arrayContaining(['Ana Admin', 'Gil Gestor']),
      },
      { id: 'f2', kind: 'text', column: 'username', operator: 'ilike', defaultValue: '%' },
    ],
    fixedConditions: ["lower(name) <> 'ninguém'"],
  });
});

test('a run takes the filter values as parameters; an emptied filter drops its condition', async () => {
  const report = await saved('Pessoas filtradas', peopleByName);
  const rowsWith = async (filters: object) => {
    const response = await call('POST', `/reports/custom/${report.id}/run`, { filters });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().rows.map((row: string[]) => row[0]);
  };

  expect(await rowsWith({})).toEqual(['Ana Admin']);
  expect(await rowsWith({ f1: ['Gil Gestor'] })).toEqual(['Gil Gestor']);
  expect(await rowsWith({ f1: ["Ana Admin') OR ('1'='1"] })).toEqual([]);
  expect(await rowsWith({ f1: [] })).toEqual(expect.arrayContaining(['Ana Admin', 'Gil Gestor']));
});

test('the download takes the same filter values as the screen', async () => {
  const report = await saved('Pessoas baixadas', peopleByName);

  const response = await call('POST', `/reports/custom/${report.id}/export`, {
    format: 'csv',
    filters: { f1: ['Gil Gestor'] },
  });

  expect(response.body).toBe('\uFEFFname\r\nGil Gestor\r\n');
});

test('a filter value of the wrong shape, or for a filter the report lacks, is a 400', async () => {
  const report = await saved('Pessoas com erro', peopleByName);

  for (const filters of [{ f1: 'Ana Admin' }, { f9: 'x' }]) {
    const response = await call('POST', `/reports/custom/${report.id}/run`, { filters });
    expect(response.statusCode, response.body).toBe(400);
  }
});

test('a table outside the views reads as permission denied, in the database words', async () => {
  const response = await call('POST', '/reports/custom/test', { sql: 'SELECT * FROM sessions' });

  expect(response.json().error.details).toMatchObject({
    sqlState: '42501',
    message: expect.stringContaining('permission denied'),
  });
});

test('a run past the time limit is stopped and logged as timed out', async () => {
  const report = await saved('Lento', 'SELECT pg_sleep(10)');

  const response = await call('POST', `/reports/custom/${report.id}/run`);

  expect(response.statusCode, response.body).toBe(422);
  expect(response.json().error.details.sqlState).toBe('57014');
  const [run] = await runsOf(report.id);
  expect(run).toMatchObject({ outcome: 'timed_out', rowCount: 0, reportName: 'Lento' });
});

test('the row cap holds on screen and in the download', async () => {
  const report = await saved('Muitas linhas', 'SELECT n FROM generate_series(1, 10005) AS n');

  const shown = await call('POST', `/reports/custom/${report.id}/run`);
  const downloaded = await call('POST', `/reports/custom/${report.id}/export`, { format: 'csv' });

  expect(shown.json()).toMatchObject({ rowCount: 10_000, isTruncated: true });
  expect(shown.json().rows).toHaveLength(10_000);
  expect(downloaded.statusCode).toBe(200);
  const lines = downloaded.body.trim().split('\r\n');
  expect(lines).toHaveLength(10_001);
  expect(lines.at(-1)).toBe('10000');
});

test('Excel keeps numbers and dates as cells and text literal', async () => {
  const report = await saved(
    'Planilha: teste',
    "SELECT 2.5::numeric AS horas, DATE '2026-12-04' AS dia, '=SOMA(A1)' AS texto",
  );

  const response = await call('POST', `/reports/custom/${report.id}/export`, { format: 'xlsx' });

  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['content-disposition']).toMatch(
    /^attachment; filename="relatorio-planilha-teste-\d{4}-\d{2}-\d{2}\.xlsx"$/,
  );
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(response.rawPayload as unknown as ArrayBuffer);
  const row = workbook.worksheets[0]!.getRow(2);
  expect(row.getCell(1).value).toBe(2.5);
  expect(row.getCell(2).value).toEqual(new Date('2026-12-04T00:00:00.000Z'));
  expect(row.getCell(3).value).toBe('=SOMA(A1)');
});

test('CSV quotes what needs quoting and keeps formulas from starting', async () => {
  const report = await saved('CSV', `SELECT 'a,b' AS "texto, com vírgula", '=1+1' AS formula`);

  const response = await call('POST', `/reports/custom/${report.id}/export`, { format: 'csv' });

  expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
  expect(response.body).toBe('﻿"texto, com vírgula",formula\r\n"a,b",\'=1+1\r\n');
});

test('saving, changing and deleting write events with the name, SQL and author', async () => {
  const report = await saved('Eventos', 'SELECT 1', 'Primeiro');
  const changed = await call('PATCH', `/reports/custom/${report.id}`, { sql: 'SELECT 2' });
  const deleted = await call('DELETE', `/reports/custom/${report.id}`);

  expect(changed.statusCode, changed.body).toBe(200);
  expect(changed.json()).toMatchObject({ sql: 'SELECT 2', name: 'Eventos' });
  expect(deleted.statusCode).toBe(204);
  const written = await app.db
    .select({ type: events.type, actorId: events.actorId, payload: events.payload })
    .from(events)
    .where(eq(events.entityId, report.id))
    .orderBy(events.seq);
  expect(written).toEqual([
    {
      type: 'custom_report.created',
      actorId: admin.id,
      payload: { after: { name: 'Eventos', description: 'Primeiro', sql: 'SELECT 1' } },
    },
    {
      type: 'custom_report.updated',
      actorId: admin.id,
      payload: { before: { sql: 'SELECT 1' }, after: { sql: 'SELECT 2' } },
    },
    {
      type: 'custom_report.deleted',
      actorId: admin.id,
      payload: { before: { name: 'Eventos', description: 'Primeiro', sql: 'SELECT 2' } },
    },
  ]);
  expect((await call('GET', `/reports/custom/${report.id}`)).statusCode).toBe(404);
});

test('a run is logged with who ran it, its rows and time, and an event without rows', async () => {
  const report = await saved('Registro', 'SELECT 1 AS um UNION ALL SELECT 2');

  await call('POST', `/reports/custom/${report.id}/run`);

  const [run] = await runsOf(report.id);
  expect(run).toMatchObject({
    ranBy: admin.id,
    outcome: 'succeeded',
    rowCount: 2,
    isTruncated: false,
    isTest: false,
    sqlText: 'SELECT 1 AS um UNION ALL SELECT 2',
  });
  const [event] = await app.db
    .select({ type: events.type, payload: events.payload })
    .from(events)
    .where(eq(events.entityId, run!.id));
  expect(event).toEqual({
    type: 'custom_report_run.recorded',
    payload: {
      reportId: report.id,
      isTest: false,
      outcome: 'succeeded',
      rowCount: 2,
      isTruncated: false,
      durationMilliseconds: run!.durationMilliseconds,
    },
  });
});

test('people without reports.custom do not see custom reports at all: 404', async () => {
  const report = await saved('Só administradores', 'SELECT 1');

  for (const [method, url, payload] of [
    ['GET', '/reports/custom', undefined],
    ['GET', '/reports/custom/views', undefined],
    ['POST', '/reports/custom', { name: 'X', sql: 'SELECT 1' }],
    ['POST', '/reports/custom/test', { sql: 'SELECT 1' }],
    ['GET', `/reports/custom/${report.id}`, undefined],
    ['PATCH', `/reports/custom/${report.id}`, { name: 'Y' }],
    ['DELETE', `/reports/custom/${report.id}`, undefined],
    ['GET', `/reports/custom/${report.id}/filters`, undefined],
    ['POST', `/reports/custom/${report.id}/run`, undefined],
    ['POST', `/reports/custom/${report.id}/export`, { format: 'csv' }],
  ] as const) {
    const response = await call(method, url, payload, managerCookie);
    expect(response.statusCode, `${method} ${url}`).toBe(404);
  }
});

test('a profile given reports.custom may use them', async () => {
  const [row] = await app.db.select().from(users).where(eq(users.id, manager.id));
  await app.db.insert(permissionProfileGrants).values({
    companyId: admin.companyId,
    profileId: row!.profileId,
    permissionKey: 'reports.custom',
  });
  try {
    const response = await call('POST', '/reports/custom/test', { sql: 'SELECT 1' }, managerCookie);

    expect(response.statusCode, response.body).toBe(200);
  } finally {
    await app.db
      .delete(permissionProfileGrants)
      .where(
        and(
          eq(permissionProfileGrants.profileId, row!.profileId),
          eq(permissionProfileGrants.permissionKey, 'reports.custom'),
        ),
      );
  }
});

test('an unknown id is a 404, like a hidden one', async () => {
  for (const [method, url] of [
    ['GET', `/reports/custom/${newId()}`],
    ['GET', `/reports/custom/${newId()}/filters`],
    ['POST', `/reports/custom/${newId()}/run`],
    ['DELETE', `/reports/custom/${newId()}`],
  ] as const) {
    expect((await call(method, url)).statusCode, `${method} ${url}`).toBe(404);
  }
});

test('the views the reporting role reads are listed for the editor', async () => {
  const response = await call('GET', '/reports/custom/views');

  expect(response.statusCode, response.body).toBe(200);
  const names = response.json().views.map((view: { name: string }) => view.name);
  expect(names).toContain('report_tasks');
  expect(names).toContain('report_custom_report_runs');
});

test('without REPORT_READER_DATABASE_URL reports can be saved but not run', async () => {
  const unconfigured = await buildTestApp({ db: app.db });
  try {
    const cookie = await loginAs(unconfigured.app, admin);
    const inject = (method: 'GET' | 'POST', url: string, payload?: object) =>
      unconfigured.app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload });

    const list = await inject('GET', '/reports/custom');
    const created = await inject('POST', '/reports/custom', { name: 'Guardado', sql: 'SELECT 1' });
    const tested = await inject('POST', '/reports/custom/test', { sql: 'SELECT 1' });

    expect(list.json().availability).toBe('not_configured');
    expect(created.statusCode).toBe(201);
    expect(tested.statusCode).toBe(409);
    expect(tested.json().error).toMatchObject({
      code: 'custom_reports_unavailable',
      details: { reason: 'not_configured' },
    });
  } finally {
    await unconfigured.close();
  }
});

test('a REPORT_READER_DATABASE_URL with the app’s own user is refused, not used', async () => {
  const appUser = await buildTestApp({ db: app.db, reportReaderDatabaseUrl: testDb.url });
  try {
    const cookie = await loginAs(appUser.app, admin);

    const response = await appUser.app.inject({
      method: 'POST',
      url: '/api/v1/reports/custom/test',
      headers: { cookie },
      payload: { sql: 'SELECT 1' },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().error.details).toEqual({ reason: 'reader_too_powerful' });
  } finally {
    await appUser.close();
  }
});

// Last: it adds a second company to this database, which every later run would refuse.
test('an installation with more than one company runs none: the views mix companies', async () => {
  await executeCommand(app.db, { actor: systemActor(newId()), now: new Date() }, createCompany, {
    name: 'Outra empresa',
    timezone: 'America/Sao_Paulo',
  });

  const list = await call('GET', '/reports/custom');
  const tested = await call('POST', '/reports/custom/test', { sql: 'SELECT 1' });

  expect(list.json().availability).toBe('several_companies');
  expect(tested.statusCode).toBe(409);
  expect(tested.json().error.details).toEqual({ reason: 'several_companies' });
});
