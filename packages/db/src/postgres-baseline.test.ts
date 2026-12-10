// The new baseline installs the entire contract and can be applied twice without changing data.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { Client } from 'pg';
import { startLocalPostgres } from './postgres-server.js';
import { createDb } from './client.js';
import { runMigrations } from './migrate.js';

/** Every migration in the journal, so the check below never needs a new number by hand. */
const journalEntries = (
  JSON.parse(
    readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8'),
  ) as { entries: unknown[] }
).entries.length;
test('fresh PostgreSQL baseline contains all report views and domain functions and is idempotent', async () => {
  const server = await startLocalPostgres();
  const db = createDb(server.url);
  try {
    try {
      await runMigrations(db);
      await runMigrations(db);
    } catch (error) {
      let cause: unknown = error;
      while (cause instanceof Error && cause.cause) cause = cause.cause;
      throw new Error(
        `${(error as { query?: string }).query?.slice(0, 100)}: ${cause instanceof Error ? cause.message : String(cause)} at ${(cause as { position?: string }).position}: ${(error as { query?: string }).query?.slice(Number((cause as { position?: string }).position) - 100, Number((cause as { position?: string }).position) + 140)}`,
      );
    }
    const client = new Client({ connectionString: server.url });
    await client.connect();
    try {
      const views = await client.query(
        "SELECT viewname FROM pg_views WHERE schemaname='public' AND viewname LIKE 'report_%'",
      );
      // The 39 report views of 0000_baseline.sql, 0001's report_planned_projects, 0006's
      // report_planned_titles, 0007's report_board_organize_order, 0009's report_task_shares,
      // 0015's report_daily_hours, 0016's report_planned_steps, 0018's report_activity_log and 0020's
      // report_justification_reasons; a migration that adds one raises this number.
      expect(views.rowCount).toBe(47);
      expect(
        (
          await client.query(
            "SELECT column_description_contains('<p>CHANGELOG</p>', 'changelog') AS yes",
          )
        ).rows[0].yes,
      ).toBe(true);
      expect(
        (await client.query('SELECT sprint_capacity_minutes(NULL,NULL,NULL,NULL) AS minutes'))
          .rows[0].minutes,
      ).toBeNull();
      expect(
        (await client.query('SELECT count(*) AS count FROM __drizzle_migrations')).rows[0].count,
      ).toBe(String(journalEntries));
    } finally {
      await client.end();
    }
  } finally {
    await db.$client.end();
    await server.stop();
  }
}, 120000);
