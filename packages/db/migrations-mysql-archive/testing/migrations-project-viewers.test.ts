// Migration 0041 (project visibility: the people and teams chosen to see a project) against a
// database at 0038 that already holds projects imported from Runrun.it, one of them "Apenas
// usuários selecionados": the two tables arrive empty, the projects stay as they were, and
// report_projects names nobody chosen yet. Running it again changes nothing.
// Raw inserts are the allowed exception to "every write goes through a command": they build the
// old database and stand in for rows the commands would write.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE = '0038_remove_profile_details';

let db: Db;
let drop: () => Promise<void>;

const ids = { company: newId(), client: newId(), open: newId(), restricted: newId() };

async function populateOldSchema(): Promise<void> {
  const now = sql.raw(`'2026-11-29 09:00:00.000'`);
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${now}, ${now})`,
    sql`INSERT INTO clients (id, company_id, name, is_active, created_at, updated_at)
        VALUES (${ids.client}, ${ids.company}, 'Padaria', true, ${now}, ${now})`,
    sql`INSERT INTO projects (id, company_id, client_id, name, is_closed, is_visible_to_everyone,
                              created_at, updated_at)
        VALUES (${ids.open}, ${ids.company}, ${ids.client}, 'Site', false, true, ${now}, ${now}),
               (${ids.restricted}, ${ids.company}, ${ids.client}, 'Folha', false, false,
                ${now}, ${now})`,
  ];
  for (const statement of statements) await db.execute(statement);
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE));
  await populateOldSchema();
  await runMigrations(db);
});

afterAll(async () => {
  await drop?.();
});

async function columnsOf(table: string): Promise<string[]> {
  const rows = await queryRows<{ name: string }>(
    db,
    sql`SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${table} ORDER BY ORDINAL_POSITION`,
  );
  return rows.map((row) => row.name);
}

test('project_viewers and project_viewer_teams arrive, empty', async () => {
  expect(await columnsOf('project_viewers')).toEqual([
    'project_id',
    'user_id',
    'company_id',
    'created_at',
  ]);
  expect(await columnsOf('project_viewer_teams')).toEqual([
    'project_id',
    'team_id',
    'company_id',
    'created_at',
  ]);
  const counts = await queryRows<{ people: number; teams: number }>(
    db,
    sql`SELECT (SELECT COUNT(*) FROM project_viewers) AS people,
               (SELECT COUNT(*) FROM project_viewer_teams) AS teams`,
  );
  expect(counts[0]).toEqual({ people: 0, teams: 0 });
});

test('report_projects keeps each project and names nobody chosen yet', async () => {
  const rows = await queryRows<Record<string, unknown>>(
    db,
    sql`SELECT project, visibility, chosen_people, chosen_teams FROM report_projects
        ORDER BY project`,
  );

  expect(rows).toEqual([
    {
      project: 'Folha',
      visibility: 'Apenas pessoas selecionadas',
      chosen_people: null,
      chosen_teams: null,
    },
    { project: 'Site', visibility: 'Visível para todos', chosen_people: null, chosen_teams: null },
  ]);
  const viewers = await queryRows(db, sql`SELECT * FROM report_project_viewers`);
  expect(viewers).toEqual([]);
});

test('running the migrations again changes nothing', async () => {
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);

  await expect(runMigrations(db)).resolves.toBeUndefined();

  expect(await columnsOf('project_viewers')).toContain('user_id');
});
