// The filter screen of a custom report comes from its SQL (custom-report-filters.ts): each
// top-level AND condition comparing a column with values written in the SQL becomes a filter,
// with those values as its defaults. Every other condition stays as written and is listed.
import { expect, test } from 'vitest';
import { planCustomReportFilters, type ViewColumnTypes } from './custom-report-filters.js';
import { readCustomReportSql } from './custom-report-sql.js';

async function filtersOf(sql: string, views: ViewColumnTypes | null = null) {
  return planCustomReportFilters(await readCustomReportSql(sql), views);
}

/** What the filter screen shows: the definitions, without the plan's own bookkeeping. */
async function screenOf(sql: string, views: ViewColumnTypes | null = null) {
  const plan = await filtersOf(sql, views);
  return {
    filters: plan.filters.map((filter) => filter.definition),
    fixedConditions: plan.fixedConditions,
  };
}

test('BETWEEN two dates becomes a date range with the dates as its default', async () => {
  const screen = await screenOf(
    "SELECT * FROM report_tasks WHERE data_entrega BETWEEN '2026-12-01' AND '2026-12-31'",
  );

  expect(screen.filters).toEqual([
    {
      id: 'f1',
      kind: 'range',
      column: 'data_entrega',
      valueType: 'date',
      defaultValue: { from: '2026-12-01', to: '2026-12-31' },
    },
  ]);
  expect(screen.fixedConditions).toEqual([]);
});

test('a >= and a <= on the same column are one range; a lone bound leaves the other end open', async () => {
  const screen = await screenOf(
    'SELECT * FROM report_time_entries WHERE hours >= 1 AND hours <= 8 AND minutes > 30',
  );

  expect(screen.filters).toEqual([
    {
      id: 'f1',
      kind: 'range',
      column: 'hours',
      valueType: 'number',
      defaultValue: { from: '1', to: '8' },
    },
    {
      id: 'f2',
      kind: 'range',
      column: 'minutes',
      valueType: 'number',
      defaultValue: { from: '30', to: null },
    },
  ]);
});

test('a time of day or a timestamp cast makes a date-and-time range', async () => {
  const screen = await screenOf(
    "SELECT * FROM report_tasks WHERE created_at >= '2026-12-01 08:00' AND updated_at <= TIMESTAMP '2026-12-02'",
  );

  expect(screen.filters.map((filter) => filter.kind === 'range' && filter.valueType)).toEqual([
    'datetime',
    'datetime',
  ]);
});

test('col = value is a single choice, IN a multiple choice, LIKE and ILIKE a text', async () => {
  const screen = await screenOf(`SELECT * FROM report_tasks
    WHERE status = 'Entregue' AND board IN ('Sprint 1', 'Sprint 2') AND title ILIKE '%login%'
      AND client LIKE 'A%'`);

  expect(screen.filters).toEqual([
    { id: 'f1', kind: 'choice', column: 'status', defaultValue: 'Entregue', options: null },
    {
      id: 'f2',
      kind: 'multiple',
      column: 'board',
      defaultValue: ['Sprint 1', 'Sprint 2'],
      options: null,
    },
    { id: 'f3', kind: 'text', column: 'title', operator: 'ilike', defaultValue: '%login%' },
    { id: 'f4', kind: 'text', column: 'client', operator: 'like', defaultValue: 'A%' },
  ]);
});

test('a column with COLLATE is still a filter column: LIKE needs it on the views', async () => {
  // The views compare text ignoring case and accents (collation rr_ci), and PostgreSQL 17 refuses
  // LIKE and ILIKE there: the SQL says `title COLLATE "C" ILIKE …`.
  const screen = await screenOf(
    `SELECT * FROM report_tasks WHERE title COLLATE "C" ILIKE '%login%'`,
  );

  expect(screen.filters).toEqual([
    { id: 'f1', kind: 'text', column: 'title', operator: 'ilike', defaultValue: '%login%' },
  ]);
});

test('a qualified column keeps its own name, and its view gives the range its type', async () => {
  const views: ViewColumnTypes = new Map([
    ['report_tasks', new Map([['estimated_hours', 'numeric']])],
  ]);

  const plan = await filtersOf(
    "SELECT t.title FROM report_tasks AS t WHERE t.estimated_hours BETWEEN '1' AND '5'",
    views,
  );

  expect(plan.filters[0]!.definition).toMatchObject({
    column: 'estimated_hours',
    valueType: 'number',
  });
  expect(plan.filters[0]!.source).toEqual({ view: 'report_tasks', column: 'estimated_hours' });
});

test('a column found in only one of the joined views is read from that view', async () => {
  const views: ViewColumnTypes = new Map([
    ['report_tasks', new Map([['title', 'text']])],
    ['report_people', new Map([['name', 'text']])],
  ]);

  const plan = await filtersOf(
    "SELECT * FROM report_tasks JOIN report_people ON true WHERE name = 'Ana'",
    views,
  );

  expect(plan.filters[0]!.source).toEqual({ view: 'report_people', column: 'name' });
});

test('conditions that are not a column against values stay fixed, as SQL text', async () => {
  const screen = await screenOf(`SELECT * FROM report_tasks
    WHERE lower(title) = 'x' AND (status = 'a' OR status = 'b') AND due_at NOT BETWEEN '2026-01-01' AND '2026-02-01'
      AND board = client AND finished_at IS NULL AND status = 'Entregue'`);

  expect(screen.filters.map((filter) => filter.column)).toEqual(['status']);
  expect(screen.fixedConditions).toEqual([
    "lower(title) = 'x'",
    "status = 'a' OR status = 'b'",
    "due_at NOT BETWEEN '2026-01-01' AND '2026-02-01'",
    'board = client',
    'finished_at IS NULL',
  ]);
});

test('only the main query WHERE makes filters, not one inside a WITH or a subquery', async () => {
  const screen = await screenOf(`WITH recent AS (SELECT * FROM report_tasks WHERE status = 'x')
    SELECT * FROM recent WHERE id IN (SELECT id FROM report_tasks WHERE board = 'y')`);

  expect(screen.filters).toEqual([]);
  expect(screen.fixedConditions).toEqual(["id IN (SELECT id FROM report_tasks WHERE board = 'y')"]);
});

test('a query without WHERE, or a UNION, has no filters', async () => {
  expect(await screenOf('SELECT * FROM report_people')).toEqual({
    filters: [],
    fixedConditions: [],
  });
  expect(
    (await screenOf("SELECT 1 WHERE true UNION SELECT 2 FROM report_people WHERE name = 'x'"))
      .filters,
  ).toEqual([]);
});
