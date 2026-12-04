// The Configurações panel's migrations, 0012 (tags) and 0013 (archived teams), run against a
// populated database at the schema before them (0011), as a real installation would meet them.
// Raw inserts are the allowed exception to "every write goes through a command": they build the
// old database, which has no commands for these tables.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { isDuplicateEntryError, queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE_PANEL = '0011_descriptions_as_html';

let db: Db;
let drop: () => Promise<void>;

const ids = {
  company: newId(),
  user: newId(),
  board: newId(),
  stage: newId(),
  type: newId(),
  client: newId(),
  project: newId(),
  task: newId(),
  team: newId(),
};

/**
 * What a company at schema 0010 holds: a person in a team, the team's board, and on it a task of
 * a type and a project.
 */
async function populateOldSchema(): Promise<void> {
  const now = sql`'2026-11-27 12:00:00.000'`;
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${now}, ${now})`,
    sql`INSERT INTO users (id, company_id, email, name, role, is_active, locale, created_at, updated_at)
        VALUES (${ids.user}, ${ids.company}, 'ana@acme.test', 'Ana', 'admin', true, 'pt-BR', ${now}, ${now})`,
    sql`INSERT INTO teams (id, company_id, name, created_at, updated_at)
        VALUES (${ids.team}, ${ids.company}, 'Produto', ${now}, ${now})`,
    sql`INSERT INTO team_members (team_id, user_id, company_id, is_manager, created_at, updated_at)
        VALUES (${ids.team}, ${ids.user}, ${ids.company}, false, ${now}, ${now})`,
    sql`INSERT INTO boards (id, company_id, name, team_id, created_at, updated_at)
        VALUES (${ids.board}, ${ids.company}, 'Produto', ${ids.team}, ${now}, ${now})`,
    sql`INSERT INTO board_stages (id, company_id, board_id, name, position, created_at, updated_at)
        VALUES (${ids.stage}, ${ids.company}, ${ids.board}, 'Backlog', 'a0', ${now}, ${now})`,
    sql`INSERT INTO task_types (id, company_id, name, is_hidden, created_at, updated_at)
        VALUES (${ids.type}, ${ids.company}, 'Implementação Web', true, ${now}, ${now})`,
    sql`INSERT INTO clients (id, company_id, name, created_at, updated_at)
        VALUES (${ids.client}, ${ids.company}, 'Cliente X', ${now}, ${now})`,
    sql`INSERT INTO projects (id, company_id, client_id, name, created_at, updated_at)
        VALUES (${ids.project}, ${ids.company}, ${ids.client}, 'Site', ${now}, ${now})`,
    sql`INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, project_id, type_id, position, created_at, updated_at)
        VALUES (${ids.task}, ${ids.company}, 1, 'Primeira', ${ids.board}, ${ids.stage}, ${ids.project}, ${ids.type}, 'a0', ${now}, ${now})`,
  ];
  for (const statement of statements) await db.execute(statement);
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE_PANEL));
  await populateOldSchema();
  await runMigrations(db);
});

afterAll(async () => {
  await drop();
});

test('the rows from before the tags migration are all still there, unchanged', async () => {
  const [task] = await queryRows<Record<string, unknown>>(
    db,
    sql`SELECT title, project_id, type_id FROM tasks WHERE id = ${ids.task}`,
  );
  expect(task).toEqual({ title: 'Primeira', project_id: ids.project, type_id: ids.type });
  const [type] = await queryRows<{ is_hidden: number }>(
    db,
    sql`SELECT is_hidden FROM task_types WHERE id = ${ids.type}`,
  );
  expect(type?.is_hidden).toBe(1);
});

test('an existing team is not archived and keeps its people and its board', async () => {
  const [team] = await queryRows<{ name: string; is_archived: number }>(
    db,
    sql`SELECT name, is_archived FROM teams WHERE id = ${ids.team}`,
  );
  expect(team).toEqual({ name: 'Produto', is_archived: 0 });
  const members = await queryRows(
    db,
    sql`SELECT user_id FROM team_members WHERE team_id = ${ids.team}`,
  );
  expect(members).toEqual([{ user_id: ids.user }]);
  // Since 0029 a board's teams are rows of `board_teams`.
  const [board] = await queryRows(
    db,
    sql`SELECT team_id FROM board_teams WHERE board_id = ${ids.board}`,
  );
  expect(board).toEqual({ team_id: ids.team });
});

test('the company starts with no tags, and an existing task can be tagged', async () => {
  expect(await queryRows(db, sql`SELECT id FROM tags`)).toEqual([]);

  const tagId = newId();
  await db.execute(
    sql`INSERT INTO tags (id, company_id, name, created_at, updated_at)
        VALUES (${tagId}, ${ids.company}, 'Urgente', NOW(3), NOW(3))`,
  );
  await db.execute(
    sql`INSERT INTO task_tags (task_id, tag_id, created_at) VALUES (${ids.task}, ${tagId}, NOW(3))`,
  );

  const rows = await queryRows<{ name: string; is_archived: number; color: string | null }>(
    db,
    sql`SELECT tags.name, tags.is_archived, tags.color FROM task_tags
        JOIN tags ON tags.id = task_tags.tag_id WHERE task_tags.task_id = ${ids.task}`,
  );
  expect(rows).toEqual([{ name: 'Urgente', is_archived: 0, color: null }]);
});

test('a tag name is taken once per company, whatever its accents and capitals', async () => {
  const insertTag = (name: string) =>
    db.execute(
      sql`INSERT INTO tags (id, company_id, name, created_at, updated_at)
          VALUES (${newId()}, ${ids.company}, ${name}, NOW(3), NOW(3))`,
    );
  await insertTag('Revisão');
  const error = await insertTag('REVISAO').catch((caught: unknown) => caught);
  expect(isDuplicateEntryError(error)).toBe(true);
});
