// Running a custom report with the filter screen's values (custom-report-binding.ts): each
// filter's values replace the SQL's own as bind parameters ($1, $2…) in the parse tree, which is
// then written back as SQL. A value is never put into the SQL text; an emptied filter drops its
// condition.
import type { CustomReportFilterValues } from '@rr/shared';
import { expect, test } from 'vitest';
import { bindCustomReportFilters } from './custom-report-binding.js';
import { planCustomReportFilters } from './custom-report-filters.js';
import { readCustomReportSql } from './custom-report-sql.js';

async function bind(sql: string, values: CustomReportFilterValues = {}) {
  const query = await readCustomReportSql(sql);
  return bindCustomReportFilters(query, planCustomReportFilters(query, null), values);
}

const delivered = `SELECT title FROM report_tasks
WHERE delivered_at BETWEEN '2026-12-01' AND DATE '2026-12-31'
  AND status = 'Entregue' AND board IN ('Sprint 1', 'Sprint 2') AND title ILIKE '%login%'
  AND finished_at IS NOT NULL`;

test("without values, the script's own values run, as parameters", async () => {
  const bound = await bind(delivered);

  expect(bound.sql).toBe(
    'SELECT title FROM report_tasks WHERE delivered_at >= $1 AND delivered_at <= CAST($2 AS date)' +
      ' AND status = $3 AND board = ANY ($4) AND title ILIKE $5 AND finished_at IS NOT NULL',
  );
  expect(bound.params).toEqual([
    '2026-12-01',
    '2026-12-31',
    'Entregue',
    ['Sprint 1', 'Sprint 2'],
    '%login%',
  ]);
});

test('chosen values replace the defaults and never enter the SQL text', async () => {
  const bound = await bind(delivered, {
    f1: { from: '2027-01-01', to: '2027-01-31' },
    f2: "x' OR '1'='1",
    f3: ['Sprint 3'],
    f4: '%; DROP TABLE tasks; --%',
  });

  expect(bound.sql).not.toContain('2027');
  expect(bound.sql).not.toContain('DROP');
  expect(bound.params).toEqual([
    '2027-01-01',
    '2027-01-31',
    "x' OR '1'='1",
    ['Sprint 3'],
    '%; DROP TABLE tasks; --%',
  ]);
});

test('an emptied filter drops its condition; an open range end drops that bound', async () => {
  const bound = await bind(delivered, {
    f1: { from: null, to: '2027-01-31' },
    f2: null,
    f3: [],
    f4: '',
  });

  expect(bound.sql).toBe(
    'SELECT title FROM report_tasks WHERE delivered_at <= CAST($1 AS date) AND finished_at IS NOT NULL',
  );
  expect(bound.params).toEqual(['2027-01-31']);
});

test('emptying every filter of a WHERE without fixed conditions leaves no WHERE', async () => {
  const bound = await bind("SELECT name FROM report_people WHERE name = 'Ana'", { f1: null });

  expect(bound).toEqual({ sql: 'SELECT name FROM report_people', params: [] });
});

test('a range written as >= and < keeps its own operators', async () => {
  const bound = await bind('SELECT * FROM report_time_entries WHERE hours >= 1 AND hours < 8', {
    f1: { from: '2', to: '4' },
  });

  expect(bound.sql).toBe('SELECT * FROM report_time_entries WHERE hours >= $1 AND hours < $2');
  expect(bound.params).toEqual(['2', '4']);
});

test('a collated column keeps its COLLATE when written back', async () => {
  const bound = await bind(`SELECT * FROM report_tasks WHERE title COLLATE "C" ILIKE '%a%'`, {
    f1: '%b%',
  });

  expect(bound.sql).toBe('SELECT * FROM report_tasks WHERE title COLLATE "C" ILIKE $1');
  expect(bound.params).toEqual(['%b%']);
});

test('a script without filters runs exactly as written', async () => {
  const sql = "-- todas as pessoas\nSELECT name FROM report_people WHERE lower(name) = 'ana';";

  expect(await bind(sql)).toEqual({ sql, params: [] });
});

test('a value of the wrong shape for its filter is refused', async () => {
  await expect(bind(delivered, { f1: 'janeiro' })).rejects.toMatchObject({
    code: 'validation',
    status: 400,
  });
  await expect(bind(delivered, { f3: 'Sprint 3' })).rejects.toMatchObject({ code: 'validation' });
});

test('a value for a filter the report does not have is refused', async () => {
  await expect(bind(delivered, { f9: 'x' })).rejects.toMatchObject({ code: 'validation' });
});
