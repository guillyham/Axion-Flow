// The read-only user for spreadsheets (packages/db/sql/report-reader.sql): it reads the report
// views and nothing else, so passwords, sessions and API tokens stay out of reach.
import { randomBytes } from 'node:crypto';
import { newId } from '@rr/shared';
import { Client, type Client as Connection, type QueryResultRow as RowDataPacket } from 'pg';
import { companies, users } from './schema/index.js';
import { reportReaderStatements, setUpReportReader } from './report-reader.js';
import { builtInProfileIdFor, createTestDb } from './testing.js';

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let reader: Connection;
const user = `rr_reader_${randomBytes(4).toString('hex')}`;
const password = `reader-${randomBytes(12).toString('hex')}`;

/** A connection as the reader, to the test database. */
async function connectAsReader(withPassword = password) {
  const url = new URL(testDb.url);
  url.username = user;
  url.password = withPassword;
  const client = new Client({ connectionString: url.toString() });
  try {
    await client.connect();
    return client;
  } catch (error) {
    await client.end();
    throw error;
  }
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

beforeAll(async () => {
  testDb = await createTestDb();
  const companyId = newId();
  await testDb.db
    .insert(companies)
    .values({ id: companyId, name: 'Agência Fluxo', timezone: 'America/Sao_Paulo' });
  await testDb.db.insert(users).values({
    companyId,
    username: 'ana',
    email: 'ana@fluxo.test',
    name: 'Ana Souza',
    role: 'admin',
    profileId: await builtInProfileIdFor(testDb.db, companyId, 'admin'),
    passwordHash: 'secret-password-hash',
  });
  await setUpReportReader({ databaseUrl: testDb.url, password, user });
  reader = await connectAsReader();
});

afterAll(async () => {
  await reader?.end();
  await testDb.db.$client.query(`DROP OWNED BY \"${user}\"`);
  await rootQuery(`DROP ROLE IF EXISTS \"${user}\"`);
  await testDb?.drop();
});

test('the reader reads every report view', async () => {
  const { rows: views } = await reader.query<RowDataPacket>(
    `SELECT TABLE_NAME AS name FROM information_schema.VIEWS
     WHERE TABLE_SCHEMA = 'public' ORDER BY TABLE_NAME`,
  );

  expect(views.map((view) => view.name)).toEqual([
    'report_activity_log',
    'report_board_automation_runs',
    'report_board_automations',
    'report_board_organize_order',
    'report_board_teams',
    'report_boards',
    'report_clients',
    'report_column_rule_bypasses',
    'report_column_rules',
    'report_comments',
    'report_custom_report_runs',
    'report_custom_reports',
    'report_daily_hours',
    'report_errors',
    'report_holidays',
    'report_justification_reasons',
    'report_people',
    'report_permission_profiles',
    'report_personal_automation_runs',
    'report_personal_automations',
    'report_planned_estimates',
    'report_planned_projects',
    'report_planned_steps',
    'report_planned_targets',
    'report_planned_titles',
    'report_project_viewers',
    'report_projects',
    'report_sprint_capacity',
    'report_sprint_participants',
    'report_task_assignees',
    'report_task_followers',
    'report_task_followups',
    'report_task_history',
    'report_task_reopenings',
    'report_task_shares',
    'report_task_types',
    'report_tasks',
    'report_team_task_types',
    'report_teams',
    'report_time_day_justifications',
    'report_time_entries',
    'report_time_off',
    'report_user_api_credentials',
    'report_webhook_deliveries',
    'report_webhooks',
    'report_weekly_work_hours',
    'report_work_schedules',
  ]);
  for (const view of views)
    await expect(reader.query(`SELECT * FROM ${view.name}`)).resolves.toBeDefined();
  const { rows: people } = await reader.query<RowDataPacket>('SELECT name FROM report_people');
  expect(people.map((person) => person.name)).toEqual(['Ana Souza']);
});

test('the reader cannot read the tables, password hashes and auth tables included', async () => {
  for (const statement of [
    'SELECT password_hash FROM users',
    'SELECT * FROM users',
    'SELECT * FROM sessions',
    'SELECT * FROM api_tokens',
    'SELECT * FROM user_api_credentials',
    'SELECT * FROM webhooks',
    'SELECT * FROM webhook_deliveries',
    'SELECT * FROM events',
    'SELECT * FROM tasks',
  ]) {
    await expect(reader.query(statement), statement).rejects.toMatchObject({
      code: expect.stringMatching(/^(42501|25006|55000)$/),
    });
  }
});

test('the reader cannot write', async () => {
  await expect(reader.query("UPDATE report_people SET name = 'X'")).rejects.toMatchObject({
    code: expect.stringMatching(/^(42501|25006|55000)$/),
  });
  await expect(reader.query('DELETE FROM report_tasks')).rejects.toMatchObject({
    code: expect.stringMatching(/^(42501|25006|55000)$/),
  });
  await expect(
    reader.query("INSERT INTO companies (id, name, timezone) VALUES ('x', 'x', 'UTC')"),
  ).rejects.toMatchObject({ code: expect.stringMatching(/^(42501|25006|55000)$/) });
  await expect(reader.query('CREATE TABLE notes (id int)')).rejects.toMatchObject({
    code: expect.stringMatching(/^(42501|25006|55000)$/),
  });
});

test('running the script again changes the password and keeps the grants', async () => {
  const newPassword = `changed-${randomBytes(12).toString('hex')}`;

  await setUpReportReader({ databaseUrl: testDb.url, password: newPassword, user });

  await expect(connectAsReader(password)).rejects.toMatchObject({ code: '28P01' });
  const again = await connectAsReader(newPassword);
  try {
    await expect(again.query('SELECT * FROM report_tasks')).resolves.toBeDefined();
  } finally {
    await again.end();
  }
});

test('a short password is refused', async () => {
  await expect(
    setUpReportReader({ databaseUrl: testDb.url, password: 'short', user }),
  ).rejects.toThrow(/at least 12 characters/);
});

test('the script grants every report view, so a new view cannot be forgotten', async () => {
  // Listed through the app's own (privileged) connection: the reader sees only the views it was
  // granted, so asking it would hide a forgotten grant (report_task_followups and
  // report_time_day_justifications, migrations 0042 and 0043, were missed that way).
  const { rows: views } = await testDb.db.$client.query<RowDataPacket>(
    `SELECT TABLE_NAME AS name FROM information_schema.VIEWS WHERE TABLE_SCHEMA = 'public'`,
  );
  const granted = reportReaderStatements()
    .map((statement) => /^GRANT SELECT ON public\.(\w+)/.exec(statement)?.[1])
    .filter((name) => name !== undefined);

  expect(granted.sort()).toEqual(views.map((view) => view.name).sort());
});

// Regression (2026-12-07): the role had no limits, so one heavy spreadsheet or custom-report
// query could take every connection, fill the memory of a small server or its disk with
// temporary files.
test('the reader logs in with time, memory, temporary-file and connection limits', async () => {
  const { rows } = await reader.query<RowDataPacket>(
    `SELECT current_setting('statement_timeout') AS statement_timeout,
            current_setting('work_mem') AS work_mem,
            current_setting('temp_file_limit') AS temp_file_limit,
            current_setting('idle_in_transaction_session_timeout') AS idle_timeout,
            (SELECT rolconnlimit FROM pg_roles WHERE rolname = current_user) AS connection_limit`,
  );

  expect(rows[0]).toEqual({
    statement_timeout: '1min',
    work_mem: '16MB',
    temp_file_limit: '1GB',
    idle_timeout: '10min',
    connection_limit: 10,
  });
});

test('the reader cannot lift its temporary-file limit', async () => {
  await expect(reader.query('SET temp_file_limit = -1')).rejects.toMatchObject({ code: '42501' });
});

test('turning off the read-only default still grants no table writes, schema or temporary creation', async () => {
  await reader.query('SET default_transaction_read_only=off');
  try {
    for (const statement of [
      "INSERT INTO companies(id,name,timezone) VALUES ('untrusted','No','UTC')",
      'DELETE FROM companies',
      'CREATE TABLE public.reader_write_test(id integer)',
      'CREATE TEMP TABLE reader_temp_test(id integer)',
    ])
      await expect(reader.query(statement), statement).rejects.toMatchObject({ code: '42501' });
  } finally {
    await reader.query('SET default_transaction_read_only=on');
  }
});
