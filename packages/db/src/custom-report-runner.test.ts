// The custom report runner (custom-report-runner.ts): people's SQL runs as the read-only reporting
// role, one SELECT at a time, read-only, under a time limit and a row cap. These run on a real
// PostgreSQL with a reporting role made by `setUpReportReader`, as an installation would.
import { randomBytes } from 'node:crypto';
import { newId } from '@rr/shared';
import { Client } from 'pg';
import {
  createCustomReportRunner,
  type CustomReportRun,
  type CustomReportRunner,
} from './custom-report-runner.js';
import { setUpReportReader } from './report-reader.js';
import { companies, users } from './schema/index.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let runner: CustomReportRunner;
const user = `rr_reader_${randomBytes(4).toString('hex')}`;
const password = `reader-${randomBytes(12).toString('hex')}`;
const companyId = newId();

/** The test database's URL, logging in as the reporting role. */
function readerUrl(withPassword = password) {
  const url = new URL(testDb.url);
  url.username = user;
  url.password = withPassword;
  return url.toString();
}

async function rootQuery(statement: string) {
  const connection = new Client({ connectionString: process.env.RR_TEST_POSTGRES_URL! });
  await connection.connect();
  try {
    await connection.query(statement);
  } finally {
    await connection.end();
  }
}

function succeeded(run: CustomReportRun) {
  if (run.outcome !== 'succeeded') throw new Error(`expected rows, got ${JSON.stringify(run)}`);
  return run.result;
}

function refused(run: CustomReportRun) {
  if (run.outcome === 'succeeded') throw new Error('expected a refusal, got rows');
  return run;
}

beforeAll(async () => {
  testDb = await createTestDb();
  await testDb.db
    .insert(companies)
    .values({ id: companyId, name: 'Agência Fluxo', timezone: 'America/Sao_Paulo' });
  const profileId = await builtInProfileIdFor(testDb.db, companyId, 'admin');
  for (const [username, name] of [
    ['ana', 'Ana Souza'],
    ['bruno', 'Bruno Lima'],
    ['carla', 'Carla Dias'],
  ] as const) {
    await testDb.db.insert(users).values({
      companyId,
      username,
      name,
      role: 'admin',
      profileId,
      passwordHash: 'secret-password-hash',
    });
  }
  await setUpReportReader({ databaseUrl: testDb.url, password, user });
  runner = createCustomReportRunner({ databaseUrl: readerUrl(), timeoutMilliseconds: 1500 });
});

afterAll(async () => {
  await runner?.close();
  await testDb.db.$client.query(`DROP OWNED BY "${user}"`);
  await rootQuery(`DROP ROLE IF EXISTS "${user}"`);
  await testDb?.drop();
});

test('a SELECT on a report view returns its columns and rows', async () => {
  const result = succeeded(
    await runner.run('SELECT name, is_active FROM report_people ORDER BY name', 100),
  );

  expect(result.columns).toEqual([
    { name: 'name', kind: 'text' },
    { name: 'is_active', kind: 'text' },
  ]);
  expect(result.rows.map((row) => row[0])).toEqual(['Ana Souza', 'Bruno Lima', 'Carla Dias']);
  expect(result).toMatchObject({ rowCount: 3, rowLimit: 100, isTruncated: false });
  expect(result.durationMilliseconds).toBeGreaterThanOrEqual(0);
});

test('a WITH query, a trailing semicolon and comments are one statement and run', async () => {
  const sql = `-- Pessoas por nome
WITH people AS (SELECT name FROM report_people)
SELECT count(*) AS total FROM people; -- fim`;

  const result = succeeded(await runner.run(sql, 100));

  expect(result.rows).toEqual([['3']]);
  expect(result.columns).toEqual([{ name: 'total', kind: 'number' }]);
});

test('values keep their kind: numbers, booleans, dates and local times', async () => {
  const result = succeeded(
    await runner.run(
      `SELECT 7 AS small, 9007199254740993::bigint AS big, 1.50::numeric AS decimal, true AS yes,
              DATE '2026-12-04' AS day, TIMESTAMP '2026-12-04 10:30:00' AS moment, NULL AS nothing`,
      10,
    ),
  );

  expect(result.columns.map((column) => column.kind)).toEqual([
    'number',
    'number',
    'number',
    'boolean',
    'date',
    'timestamp',
    'text',
  ]);
  expect(result.rows).toEqual([
    [7, '9007199254740993', '1.50', true, '2026-12-04', '2026-12-04 10:30:00', null],
  ]);
});

test('two columns of the same name both come back', async () => {
  const result = succeeded(await runner.run('SELECT 1 AS n, 2 AS n', 10));

  expect(result.columns.map((column) => column.name)).toEqual(['n', 'n']);
  expect(result.rows).toEqual([[1, 2]]);
});

test('filter values travel as bind parameters, never as SQL text', async () => {
  const sql = 'SELECT name FROM report_people WHERE name = $1 OR name = ANY($2) ORDER BY name';

  const chosen = succeeded(await runner.run(sql, 100, ['Bruno Lima', ['Carla Dias']]));
  const injected = succeeded(await runner.run(sql, 100, ["x' OR '1'='1", []]));

  expect(chosen.rows).toEqual([['Bruno Lima'], ['Carla Dias']]);
  expect(injected.rows).toEqual([]);
});

test.each([
  ['INSERT', "INSERT INTO companies (id, name, timezone) VALUES ('x', 'x', 'UTC')"],
  ['UPDATE', "UPDATE report_people SET name = 'X'"],
  ['DELETE', 'DELETE FROM report_tasks'],
  ['CREATE', 'CREATE TABLE notes (id int)'],
  ['DROP', 'DROP VIEW report_people'],
  ['a writing WITH', 'WITH gone AS (DELETE FROM companies RETURNING id) SELECT * FROM gone'],
  ['SET', 'SET statement_timeout = 0'],
])('%s is refused with the database message', async (_kind, sql) => {
  const failure = refused(await runner.run(sql, 100));

  expect(failure.outcome).toBe('failed');
  expect(failure.failure.message.length).toBeGreaterThan(0);
  expect(failure.failure.sqlState).toMatch(/^[0-9A-Z]{5}$/);
});

test('a table outside the report views is refused as permission denied', async () => {
  for (const sql of ['SELECT password_hash FROM users', 'SELECT * FROM sessions']) {
    const failure = refused(await runner.run(sql, 100));

    expect(failure.failure).toMatchObject({ sqlState: '42501' });
    expect(failure.failure.message).toMatch(/permission denied/);
  }
});

test('two statements are refused, and the first one does not run either', async () => {
  const failure = refused(
    await runner.run('SELECT name FROM report_people; SELECT pg_sleep(5)', 100),
  );

  expect(failure.outcome).toBe('failed');
  expect(failure.failure.sqlState).toBe('42601');
  expect(failure.durationMilliseconds).toBeLessThan(1000);
});

test('a query that runs past the time limit is stopped', async () => {
  const failure = refused(await runner.run('SELECT pg_sleep(10)', 100));

  expect(failure.outcome).toBe('timed_out');
  expect(failure.failure.sqlState).toBe('57014');
  expect(failure.durationMilliseconds).toBeLessThan(5000);
});

test('turning the time limit off on the way is refused before it runs', async () => {
  const failure = refused(
    await runner.run("SELECT set_config('statement_timeout', '0', false), pg_sleep(10)", 100),
  );

  expect(failure.outcome).toBe('failed');
  expect(failure.failure.sqlState).toBe('42501');
  expect(failure.durationMilliseconds).toBeLessThan(1000);
});

// Regression (2026-12-07): work_mem is a setting anyone may change for their own session, so SQL
// that called set_config could give itself gigabytes of sort and hash memory on a small server.
test.each([
  ['set_config', "SELECT set_config('work_mem', '64GB', false)"],
  [
    'set_config, qualified and quoted',
    `SELECT "pg_catalog"."set_config"('work_mem', '64GB', true)`,
  ],
  [
    'set_config in a subquery',
    "SELECT n FROM (SELECT set_config('work_mem', '1TB', false)) AS s(n)",
  ],
  ['an escaped name', `SELECT U&"set\\005fconfig"('work_mem', '64GB', false)`],
  ['SQL run from text', "SELECT query_to_xml('SELECT 1', true, false, '')"],
  ['SQL run from text by ts_stat', "SELECT * FROM ts_stat('SELECT to_tsvector(''a'')')"],
])('%s is refused before it runs', async (_kind, sql) => {
  const failure = refused(await runner.run(sql, 100));

  expect(failure.outcome).toBe('failed');
  expect(failure.failure.sqlState).toBe('42501');
  expect(failure.failure.message).toMatch(/cannot be used in a custom report/);
});

test('a report runs with the safe memory limit, whatever the role default says', async () => {
  await rootQuery(`ALTER ROLE "${user}" SET work_mem = '512MB'`);
  try {
    const result = succeeded(await runner.run("SELECT current_setting('work_mem')", 10));

    expect(result.rows).toEqual([['16MB']]);
  } finally {
    await rootQuery(`ALTER ROLE "${user}" SET work_mem = '16MB'`);
  }
});

test('a reporting role without a temporary-file limit is refused, not used', async () => {
  await rootQuery(`ALTER ROLE "${user}" RESET temp_file_limit`);
  try {
    await expect(runner.run('SELECT 1', 10)).rejects.toMatchObject({
      code: 'custom_reports_unavailable',
      details: { reason: 'reader_too_powerful' },
    });
  } finally {
    await rootQuery(`ALTER ROLE "${user}" SET temp_file_limit = '1GB'`);
  }
});

test('the row cap returns the first rows and says more were left', async () => {
  const result = succeeded(await runner.run('SELECT n FROM generate_series(1, 2500) AS n', 2000));

  expect(result.rowCount).toBe(2000);
  expect(result.rows).toHaveLength(2000);
  expect(result.rows.at(-1)).toEqual([2000]);
  expect(result.isTruncated).toBe(true);
});

test('a result exactly at the cap is not cut', async () => {
  const result = succeeded(await runner.run('SELECT n FROM generate_series(1, 50) AS n', 50));

  expect(result).toMatchObject({ rowCount: 50, isTruncated: false });
});

test('a syntax error points at the character of the SQL as written', async () => {
  const failure = refused(await runner.run('SELECT name FROM report_people WHER id = 1', 100));

  expect(failure.failure.sqlState).toBe('42601');
  // "WHER id" makes "id" the unexpected word: the 37th character of what was written.
  expect(failure.failure.position).toBe(37);
});

test('the views the reporting role reads are listed with their columns', async () => {
  const views = await runner.readableViews();

  expect(views.map((view) => view.name)).toContain('report_people');
  expect(views.every((view) => view.name.startsWith('report_'))).toBe(true);
  const people = views.find((view) => view.name === 'report_people')!;
  expect(people.columns.map((column) => column.name)).toContain('name');
});

test('a URL that logs in as a role able to read the tables is refused, not used', async () => {
  const appUser = createCustomReportRunner({ databaseUrl: testDb.url });
  try {
    await expect(appUser.run('SELECT 1', 10)).rejects.toMatchObject({
      code: 'custom_reports_unavailable',
      details: { reason: 'reader_too_powerful' },
    });
  } finally {
    await appUser.close();
  }
});

test('a reporting role that cannot log in says so, without connection details', async () => {
  const wrongPassword = createCustomReportRunner({ databaseUrl: readerUrl('wrong-password-123') });
  try {
    const error = await wrongPassword.run('SELECT 1', 10).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: 'custom_reports_unavailable',
      details: { reason: 'connection_failed' },
    });
    expect(JSON.stringify(error)).not.toContain('wrong-password-123');
  } finally {
    await wrongPassword.close();
  }
});
