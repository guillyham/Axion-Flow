// Migration 0028 (board teams) against a populated database at the schema before it (0027), as a
// real installation would meet it: every board's single `team_id` becomes a `board_teams` row,
// the column goes, the views read the new table, and running it again changes nothing.
// Raw inserts are the allowed exception to "every write goes through a command": they build the
// old database, which has no commands for these tables.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE_BOARD_TEAMS = '0028_play_pause_wording';

let db: Db;
let drop: () => Promise<void>;

const ids = {
  company: newId(),
  admin: newId(),
  web: newId(),
  mobile: newId(),
  webBoard: newId(),
  givenLaterBoard: newId(),
  teamlessBoard: newId(),
  givenEvent: newId(),
};

const BOARD_CREATED_AT = '2026-11-01 09:00:00.000';
const TEAM_GIVEN_AT = '2026-11-20 15:30:00.000';

/**
 * What a company at schema 0027 holds: two teams; a board of the Web team since its creation, a
 * board given to Mobile later (a `board.updated` says when), and a board without a team.
 */
async function populateOldSchema(): Promise<void> {
  const created = sql.raw(`'${BOARD_CREATED_AT}'`);
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${created}, ${created})`,
    sql`INSERT INTO teams (id, company_id, name, created_at, updated_at) VALUES
        (${ids.web}, ${ids.company}, 'Desenvolvimento Web', ${created}, ${created}),
        (${ids.mobile}, ${ids.company}, 'Desenvolvimento Mobile', ${created}, ${created})`,
    sql`INSERT INTO boards (id, company_id, name, team_id, created_at, updated_at) VALUES
        (${ids.webBoard}, ${ids.company}, 'Sprint 150', ${ids.web}, ${created}, ${created}),
        (${ids.givenLaterBoard}, ${ids.company}, 'Sprint 151', ${ids.mobile}, ${created}, ${created}),
        (${ids.teamlessBoard}, ${ids.company}, 'Sprint 152', NULL, ${created}, ${created})`,
    sql`INSERT INTO events (id, company_id, type, entity_type, entity_id, actor_type, actor_id,
                            payload, occurred_at)
        VALUES (${ids.givenEvent}, ${ids.company}, 'board.updated', 'board',
                ${ids.givenLaterBoard}, 'system', 'system',
                ${JSON.stringify({ before: { teamId: null }, after: { teamId: ids.mobile } })},
                ${sql.raw(`'${TEAM_GIVEN_AT}'`)})`,
  ];
  for (const statement of statements) await db.execute(statement);
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE_BOARD_TEAMS));
  await populateOldSchema();
  await runMigrations(db);
});

afterAll(async () => {
  await drop?.();
});

function boardTeamRows() {
  return queryRows<{ board_id: string; team_id: string; company_id: string; created_at: string }>(
    db,
    sql`SELECT board_id, team_id, company_id, created_at FROM board_teams ORDER BY board_id`,
  );
}

test("every board's team becomes a board_teams row, dated when the board was given to it", async () => {
  const rows = await boardTeamRows();

  expect(rows).toEqual(
    [
      {
        board_id: ids.webBoard,
        team_id: ids.web,
        company_id: ids.company,
        created_at: BOARD_CREATED_AT,
      },
      {
        board_id: ids.givenLaterBoard,
        team_id: ids.mobile,
        company_id: ids.company,
        created_at: TEAM_GIVEN_AT,
      },
    ].sort((a, b) => a.board_id.localeCompare(b.board_id)),
  );
});

test('boards.team_id is gone', async () => {
  const columns = await queryRows(
    db,
    sql`SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'boards' AND COLUMN_NAME = 'team_id'`,
  );
  expect(columns).toEqual([]);
});

test('report_boards names the teams, report_board_teams has a row per pair', async () => {
  const boards = await queryRows<{ board: string; teams: string | null; team_count: number }>(
    db,
    sql`SELECT board, teams, team_count FROM report_boards ORDER BY board`,
  );
  expect(boards).toEqual([
    { board: 'Sprint 150', teams: 'Desenvolvimento Web', team_count: 1 },
    { board: 'Sprint 151', teams: 'Desenvolvimento Mobile', team_count: 1 },
    { board: 'Sprint 152', teams: null, team_count: 0 },
  ]);

  const pairs = await queryRows<{ board: string; team: string }>(
    db,
    sql`SELECT board, team FROM report_board_teams ORDER BY board`,
  );
  expect(pairs).toEqual([
    { board: 'Sprint 150', team: 'Desenvolvimento Web' },
    { board: 'Sprint 151', team: 'Desenvolvimento Mobile' },
  ]);

  const teams = await queryRows<{ team: string; board_count: number }>(
    db,
    sql`SELECT team, board_count FROM report_teams ORDER BY team`,
  );
  expect(teams).toEqual([
    { team: 'Desenvolvimento Mobile', board_count: 1 },
    { team: 'Desenvolvimento Web', board_count: 1 },
  ]);
});

test('running the board-teams migration again changes nothing', async () => {
  const before = await boardTeamRows();
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);

  await runMigrations(db);

  expect(await boardTeamRows()).toEqual(before);
  await expect(db.execute(sql`SELECT teams FROM report_boards`)).resolves.toBeDefined();
});
