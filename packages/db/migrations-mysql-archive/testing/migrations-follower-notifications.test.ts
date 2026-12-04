// Migration 0031 (follower notifications) against a populated database at the schema before it
// (0030), as a real installation would meet it: `notifications.kind` gains `follower_added`, the
// notifications already there keep their kinds, and running it again changes nothing.
// Raw inserts are the allowed exception to "every write goes through a command": they build the
// old database, which has no commands for these tables.
import { newId } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from './client.js';
import { runMigrations } from './migrate.js';
import { databaseAtMigration } from './migration-testing.js';

const LAST_MIGRATION_BEFORE_FOLLOWER_NOTIFICATIONS = '0030_task_followers';

let db: Db;
let drop: () => Promise<void>;

const now = '2026-11-20 15:30:00.000';
const ids = {
  company: newId(),
  ana: newId(),
  marcio: newId(),
  profile: newId(),
  board: newId(),
  backlog: newId(),
  task: newId(),
  assignedNotification: newId(),
  assignedEvent: newId(),
  followerNotification: newId(),
  followerEvent: newId(),
};

/** What a company at schema 0030 holds: one task, and Márcio told he was assigned to it. */
async function populateOldSchema(): Promise<void> {
  const statements = [
    sql`INSERT INTO companies (id, name, timezone, created_at, updated_at)
        VALUES (${ids.company}, 'Acme', 'America/Sao_Paulo', ${now}, ${now})`,
    sql`INSERT INTO permission_profiles (id, company_id, name, built_in_role, created_at, updated_at)
        VALUES (${ids.profile}, ${ids.company}, 'Membro', 'member', ${now}, ${now})`,
    sql`INSERT INTO users (id, company_id, username, email, name, role, profile_id, is_active, locale, created_at, updated_at)
        VALUES (${ids.ana}, ${ids.company}, 'ana', 'ana@acme.test', 'Ana', 'member', ${ids.profile}, true, 'pt-BR', ${now}, ${now}),
               (${ids.marcio}, ${ids.company}, 'marcio', 'marcio@acme.test', 'Márcio', 'member', ${ids.profile}, true, 'pt-BR', ${now}, ${now})`,
    sql`INSERT INTO boards (id, company_id, name, created_at, updated_at)
        VALUES (${ids.board}, ${ids.company}, 'Produto', ${now}, ${now})`,
    sql`INSERT INTO board_stages (id, company_id, board_id, name, position, is_fixed, time_behaviour, is_aborted, created_at, updated_at)
        VALUES (${ids.backlog}, ${ids.company}, ${ids.board}, 'Backlog', 'a0', true, 'not_counting', false, ${now}, ${now})`,
    sql`INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, position, created_at, updated_at)
        VALUES (${ids.task}, ${ids.company}, 1, 'Seguida', ${ids.board}, ${ids.backlog}, 'a0', ${now}, ${now})`,
    sql`INSERT INTO notifications (id, company_id, user_id, kind, task_id, actor_id, event_id, data, created_at)
        VALUES (${ids.assignedNotification}, ${ids.company}, ${ids.marcio}, 'assigned', ${ids.task},
                ${ids.ana}, ${ids.assignedEvent}, '{}', ${now})`,
  ];
  for (const statement of statements) await db.execute(statement);
}

function notificationKinds() {
  return queryRows<{ id: string; kind: string }>(
    db,
    sql`SELECT id, kind FROM notifications ORDER BY id`,
  );
}

beforeAll(async () => {
  ({ db, drop } = await databaseAtMigration(LAST_MIGRATION_BEFORE_FOLLOWER_NOTIFICATIONS));
  await populateOldSchema();
  await runMigrations(db);
});

afterAll(async () => {
  await drop?.();
});

test('a notification of the new kind follower_added can be stored', async () => {
  await db.execute(
    sql`INSERT INTO notifications (id, company_id, user_id, kind, task_id, actor_id, event_id, data, created_at)
        VALUES (${ids.followerNotification}, ${ids.company}, ${ids.marcio}, 'follower_added',
                ${ids.task}, ${ids.ana}, ${ids.followerEvent}, '{}', ${now})`,
  );

  const kinds = await notificationKinds();

  expect(kinds).toContainEqual({ id: ids.followerNotification, kind: 'follower_added' });
});

test('the notifications already there keep their kinds', async () => {
  const kinds = await notificationKinds();

  expect(kinds).toContainEqual({ id: ids.assignedNotification, kind: 'assigned' });
});

test('running the migration again changes nothing', async () => {
  const before = await notificationKinds();
  await db.execute(sql`DELETE FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);

  await runMigrations(db);

  expect(await notificationKinds()).toEqual(before);
});
