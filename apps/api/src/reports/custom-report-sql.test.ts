// A custom report's SQL is read with PostgreSQL's own parser (custom-report-sql.ts) before it is
// saved, tested or run: one plain SELECT is accepted, anything else is refused with its reason.
import { expect, test } from 'vitest';
import { readCustomReportSql } from './custom-report-sql.js';

async function refusal(sql: string) {
  return readCustomReportSql(sql).then(
    () => {
      throw new Error('expected the SQL to be refused');
    },
    (error: unknown) => error,
  );
}

test('one SELECT is read, comments, WITH and a trailing semicolon included', async () => {
  const query = await readCustomReportSql(`-- Entregas do mês
WITH delivered AS (SELECT * FROM report_tasks)
SELECT title FROM delivered WHERE delivered_at >= '2026-12-01';`);

  expect(query.text).toContain('-- Entregas do mês');
  expect(query.select.whereClause).toBeDefined();
});

test.each([
  ['UNION', 'SELECT name FROM report_people UNION SELECT name FROM report_teams'],
  ['VALUES', "VALUES (1, 'um')"],
  ['TABLE', 'TABLE report_people'],
])('%s is a query too', async (_kind, sql) => {
  await expect(readCustomReportSql(sql)).resolves.toBeDefined();
});

test.each([
  ['INSERT', "INSERT INTO companies (name) VALUES ('x')"],
  ['UPDATE', "UPDATE report_people SET name = 'x'"],
  ['DELETE', 'DELETE FROM report_tasks'],
  ['CREATE', 'CREATE TABLE notes (id int)'],
  ['DROP', 'DROP VIEW report_people'],
  ['SET', 'SET statement_timeout = 0'],
  ['two statements', 'SELECT 1; SELECT 2'],
  ['only a comment', '-- nada aqui'],
])('%s is refused as not one SELECT', async (_kind, sql) => {
  expect(await refusal(sql)).toMatchObject({
    code: 'custom_report_sql_refused',
    status: 422,
    details: { reason: 'not_one_select' },
  });
});

test.each([
  ['SELECT INTO', 'SELECT * INTO copy_of_people FROM report_people'],
  ['FOR UPDATE', 'SELECT * FROM report_people FOR UPDATE'],
  ['a WITH that deletes', 'WITH gone AS (DELETE FROM tasks RETURNING id) SELECT * FROM gone'],
])('%s is refused as writing data', async (_kind, sql) => {
  expect(await refusal(sql)).toMatchObject({
    code: 'custom_report_sql_refused',
    details: { reason: 'writes_data' },
  });
});

test('a $1 is refused: the filters supply the values', async () => {
  expect(await refusal('SELECT * FROM report_people WHERE name = $1')).toMatchObject({
    code: 'custom_report_sql_refused',
    details: { reason: 'has_parameters' },
  });
});

test('a syntax error gives the parser message and the character it points at', async () => {
  expect(await refusal('SELECT name FROM report_people WHER id = 1')).toMatchObject({
    code: 'report_query_failed',
    status: 422,
    details: { sqlState: '42601', position: 37, message: 'syntax error at or near "id"' },
  });
});
