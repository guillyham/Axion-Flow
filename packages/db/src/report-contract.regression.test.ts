// Preserve the column order captured from the old synthetic database and plan every native view.
import { readFileSync } from 'node:fs';
import { createTestDb } from './testing.js';
const expected = JSON.parse(
  readFileSync(new URL('./report-columns.fixture.json', import.meta.url), 'utf8'),
) as Record<string, string[]>;
test('all 41 report views keep their exact column order and produce valid PostgreSQL execution plans', async () => {
  const test = await createTestDb();
  try {
    const columns = await test.db.$client.query<{ table_name: string; column_name: string }>(
      `SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND table_name LIKE 'report_%' ORDER BY table_name,ordinal_position`,
    );
    const actual: Record<string, string[]> = {};
    for (const row of columns.rows) (actual[row.table_name] ??= []).push(row.column_name);
    expect(actual).toEqual(expected);
    for (const name of Object.keys(expected)) {
      // Names come solely from the committed schema contract, never a request.
      if (!/^report_[a-z_]+$/.test(name)) throw new Error('Invalid report name');
      const result = await test.db.$client.query(
        `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT * FROM "${name}" LIMIT 10`,
      );
      const plan = result.rows[0]['QUERY PLAN'][0];
      expect(plan.Plan).toBeDefined();
      expect(plan['Execution Time']).toBeGreaterThanOrEqual(0);
    }
  } finally {
    await test.drop();
  }
});
