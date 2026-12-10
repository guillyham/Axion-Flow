// Migration 0012_ids_collate_c of the retired chain on a database that already has data: a
// company migrated up to 0011, filled, then migrated again. Ids must change to the "C" collation
// while the rows, the foreign keys, the running-timer rule, the report views and their grants stay
// as they were. New databases get "C" ids from 0000_baseline.sql; this still runs for a database
// created before the squash and stopped before 0012 (retired-chain.ts).
import { randomBytes } from 'node:crypto';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '@rr/shared';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createDb, type Db } from './client.js';
import { retiredChainFolder } from './retired-chain.js';
import {
  boards,
  clients,
  companies,
  events,
  notifications,
  projects,
  tags,
  taskAssignees,
  taskComments,
  taskFollowers,
  taskTags,
  taskTypes,
  teamMembers,
  teams,
  timeEntries,
} from './schema/index.js';
import { useTempDir } from './temp-dirs-vitest.js';

const MIGRATION = '0012_ids_collate_c';
const suffix = randomBytes(6).toString('hex');
const databaseName = `rr_ids_collation_${suffix}`;
/** A role like the spreadsheet reader, granted one view before the migration. */
const readerRole = `rr_ids_collation_reader_${suffix}`;
const earlierMigrations = useTempDir('ids-collation-migrations', { per: 'file' });
const migrationsThroughIt = useTempDir('ids-collation-migrations-through', { per: 'file' });

let admin: Client;
let db: Db;
let connection: Client;

const ids = {
  company: newId(),
  ana: newId(),
  bruno: newId(),
  team: newId(),
  board: newId(),
  backlog: newId(),
  working: newId(),
  client: newId(),
  project: newId(),
  design: newId(),
  tag: newId(),
  logo: newId(),
  logoReview: newId(),
  comment: newId(),
  finishedTime: newId(),
  runningTime: newId(),
  createdEvent: newId(),
  notification: newId(),
};

/** Every report view, each read as rows in a stable order, with its definition. */
async function reportViews(): Promise<Record<string, { definition: string; rows: string[] }>> {
  const views = await connection.query<{ name: string; definition: string }>(
    `SELECT viewname AS name, definition FROM pg_views WHERE schemaname = 'public' ORDER BY 1`,
  );
  const result: Record<string, { definition: string; rows: string[] }> = {};
  for (const view of views.rows) {
    // Names come from the catalogue of this throwaway database.
    const rows = await connection.query(`SELECT * FROM "${view.name}"`);
    result[view.name] = {
      definition: view.definition,
      rows: rows.rows.map((row) => JSON.stringify(row)).sort(),
    };
  }
  return result;
}

/**
 * Each view's definition as PostgreSQL prints it once it has read it back. Printing is not
 * exactly stable (an array of casts prints differently the second time), so a recreated view is
 * compared with this, not with the text the earlier migration wrote.
 */
async function reparsedDefinitions(
  views: Record<string, { definition: string }>,
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const [name, view] of Object.entries(views)) {
    await connection.query('BEGIN');
    try {
      await connection.query(`CREATE TEMPORARY VIEW reparsed AS ${view.definition}`);
      const printed = await connection.query<{ definition: string }>(
        `SELECT pg_get_viewdef('reparsed'::regclass) AS definition`,
      );
      result[name] = printed.rows[0]!.definition;
    } finally {
      await connection.query('ROLLBACK');
    }
  }
  return result;
}

async function columnCollations(): Promise<Record<string, string>> {
  const columns = await connection.query<{ name: string; collation: string }>(
    `SELECT table_name || '.' || column_name AS name, collation_name AS collation
     FROM information_schema.columns
     WHERE table_schema = 'public' AND collation_name IS NOT NULL
       AND table_name IN (SELECT table_name FROM information_schema.tables
                          WHERE table_schema = 'public' AND table_type = 'BASE TABLE')`,
  );
  return Object.fromEntries(columns.rows.map((column) => [column.name, column.collation]));
}

async function countForeignKeys(): Promise<number> {
  const result = await connection.query<{ count: string }>(
    `SELECT count(*) FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`,
  );
  return Number(result.rows[0]!.count);
}

/** The retired chain as it was before 0012: the same files, the journal cut before it. */
async function copyEarlierMigrations(): Promise<string> {
  return copyMigrationsCut(earlierMigrations.path, 0);
}

/**
 * The retired chain up to 0012 itself. Later migrations add their own foreign keys and
 * recreate views, so "after" is 0012's result alone, not today's schema.
 */
async function copyMigrationsThroughIt(): Promise<string> {
  return copyMigrationsCut(migrationsThroughIt.path, 1);
}

/** A copy of the retired chain whose journal ends `extra` entries after 0012's place. */
async function copyMigrationsCut(path: string, extra: 0 | 1): Promise<string> {
  await cp(retiredChainFolder, path, { recursive: true });
  const journalPath = join(path, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
    entries: { tag: string }[];
  };
  const cut = journal.entries.findIndex((entry) => entry.tag === MIGRATION);
  journal.entries = journal.entries.slice(0, cut + extra);
  await writeFile(journalPath, JSON.stringify(journal));
  return path;
}

async function fillCompany(): Promise<void> {
  const now = new Date('2026-11-30T12:00:00.000Z');
  await db
    .insert(companies)
    .values({ id: ids.company, name: 'Agência Fluxo', timezone: 'America/Sao_Paulo' });
  // Plain SQL rather than today's schema, here and for the users: the database stops at 0011, and
  // today's schema names columns that later migrations added (permission_profiles.has_reaches,
  // users.is_password_change_required).
  const profiles = { admin: newId(), member: newId() };
  await connection.query(
    `INSERT INTO permission_profiles
       (id, company_id, name, description, built_in_role, created_at, updated_at)
     VALUES ($1, $3, 'Administrador (P.O.)', 'Pode tudo', 'admin', $4, $4),
            ($2, $3, 'Membro', 'Faz as tarefas', 'member', $4, $4)`,
    [profiles.admin, profiles.member, ids.company, now],
  );
  await connection.query(
    `INSERT INTO permission_profile_grants (profile_id, company_id, permission_key, created_at)
     VALUES ($1, $2, 'tasks.create', $3)`,
    [profiles.member, ids.company, now],
  );
  await connection.query(
    `INSERT INTO users (id, company_id, username, name, role, profile_id, created_at, updated_at)
     VALUES ($1, $2, 'ana', 'Ana Souza', 'admin', $3, $6, $6),
            ($4, $2, 'bruno', 'Bruno Lima', 'member', $5, $6, $6)`,
    [ids.ana, ids.company, profiles.admin, ids.bruno, profiles.member, now],
  );
  await db.insert(teams).values({ id: ids.team, companyId: ids.company, name: 'Criação' });
  await db
    .insert(teamMembers)
    .values({ teamId: ids.team, userId: ids.bruno, companyId: ids.company });
  await db.insert(boards).values({ id: ids.board, companyId: ids.company, name: 'Marketing' });
  // Plain SQL for the same reason: today's board_stages schema has is_organized_automatically,
  // which 0007_board_organize_order added long after 0011.
  await connection.query(
    `INSERT INTO board_stages
       (id, company_id, board_id, name, position, is_fixed, time_behaviour, created_at, updated_at)
     VALUES ($1, $3, $4, 'Backlog', 'a0', true, DEFAULT, $5, $5),
            ($2, $3, $4, 'Trabalhando', 'a1', false, 'counting', $5, $5)`,
    [ids.backlog, ids.working, ids.company, ids.board, now],
  );
  await db.insert(clients).values({ id: ids.client, companyId: ids.company, name: 'Padaria' });
  await db.insert(projects).values({
    id: ids.project,
    companyId: ids.company,
    clientId: ids.client,
    name: 'Site novo',
  });
  await db.insert(taskTypes).values({ id: ids.design, companyId: ids.company, name: 'Design' });
  await db.insert(tags).values({ id: ids.tag, companyId: ids.company, name: 'Cliente VIP' });
  // Plain SQL rather than the tasks schema, as for the people above: tasks has columns a later
  // migration added (such as is_chain_enabled, 0017).
  await connection.query(
    `INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, project_id, type_id,
                        position, created_by, main_task_id, created_at, updated_at)
     VALUES ($1, $2, 1, 'Criar logo', $3, $4, $5, $6, 'a0', $7, NULL, $10, $10),
            ($8, $2, 2, 'Revisar logo', $3, $9, NULL, $6, 'a1', $11, $1, $10, $10)`,
    [
      ids.logo,
      ids.company,
      ids.board,
      ids.working,
      ids.project,
      ids.design,
      ids.ana,
      ids.logoReview,
      ids.backlog,
      now,
      ids.bruno,
    ],
  );
  await db.insert(taskAssignees).values({ taskId: ids.logo, userId: ids.bruno, position: 0 });
  await db.insert(taskFollowers).values({ taskId: ids.logo, userId: ids.ana, createdAt: now });
  await db.insert(taskTags).values({ taskId: ids.logo, tagId: ids.tag });
  await db.insert(taskComments).values({
    id: ids.comment,
    companyId: ids.company,
    taskId: ids.logo,
    authorId: ids.ana,
    body: 'Ficou ótimo!',
    mentions: [],
    createdAt: now,
  });
  await db.insert(timeEntries).values([
    {
      id: ids.finishedTime,
      companyId: ids.company,
      taskId: ids.logo,
      userId: ids.ana,
      source: 'timer',
      startedAt: new Date('2026-11-30T11:00:00.000Z'),
      endedAt: new Date('2026-11-30T11:30:00.000Z'),
      workedOn: '2026-11-30',
      durationSeconds: 1800,
      stageId: ids.working,
    },
    {
      id: ids.runningTime,
      companyId: ids.company,
      taskId: ids.logo,
      userId: ids.bruno,
      source: 'timer',
      // Started in the future, so its counted time stays 0 between the reads before and after
      // the migration: the views count a running timer up to the current time.
      startedAt: new Date('2099-01-05T11:45:00.000Z'),
      workedOn: '2026-11-30',
      durationSeconds: 0,
      stageId: ids.working,
    },
  ]);
  await db.insert(events).values({
    id: ids.createdEvent,
    companyId: ids.company,
    type: 'comment.created',
    entityType: 'comment',
    entityId: ids.comment,
    actorType: 'user',
    actorId: ids.ana,
    payload: { taskId: ids.logo, commentId: ids.comment },
    occurredAt: now,
  });
  await db.insert(notifications).values({
    id: ids.notification,
    companyId: ids.company,
    userId: ids.bruno,
    kind: 'comment',
    taskId: ids.logo,
    actorId: ids.ana,
    eventId: ids.createdEvent,
    data: { commentId: ids.comment },
    createdAt: now,
  });
}

let before: {
  views: Awaited<ReturnType<typeof reportViews>>;
  reparsedViews: Record<string, string>;
  foreignKeys: number;
  collations: Record<string, string>;
};

beforeAll(async () => {
  const serverUrl = new URL(process.env.RR_TEST_POSTGRES_URL!);
  serverUrl.pathname = '/postgres';
  admin = new Client({ connectionString: serverUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}" TEMPLATE template0`);
  await admin.query(`CREATE ROLE "${readerRole}" NOLOGIN`);
  const databaseUrl = new URL(serverUrl);
  databaseUrl.pathname = '/' + databaseName;
  db = createDb(databaseUrl.toString());
  connection = new Client({ connectionString: databaseUrl.toString() });
  await connection.connect();

  await migrate(db, {
    migrationsFolder: await copyEarlierMigrations(),
    migrationsSchema: 'public',
    migrationsTable: '__drizzle_migrations',
  });
  await fillCompany();
  await connection.query(`GRANT SELECT ON report_tasks TO "${readerRole}"`);
  const views = await reportViews();
  before = {
    views,
    reparsedViews: await reparsedDefinitions(views),
    foreignKeys: await countForeignKeys(),
    collations: await columnCollations(),
  };

  await migrate(db, {
    migrationsFolder: await copyMigrationsThroughIt(),
    migrationsSchema: 'public',
    migrationsTable: '__drizzle_migrations',
  });
}, 120_000);

afterAll(async () => {
  await connection?.end();
  await db?.$client.end();
  await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  await admin.query(`DROP ROLE IF EXISTS "${readerRole}"`);
  await admin.end();
});

test('every id column, and only the ids, now compares by bytes ("C")', async () => {
  const after = await columnCollations();

  const idColumns = Object.keys(before.collations).filter(
    (name) => before.collations[name] === 'rr_ci' && after[name] !== 'rr_ci',
  );
  expect(idColumns).toContain('tasks.id');
  expect(idColumns).toContain('time_entries.task_id');
  expect(idColumns).toContain('events.entity_id');
  expect(idColumns).toContain('events.task_id');
  expect(idColumns).toContain('events.actor_id');
  expect(idColumns).toContain('time_entries.running_user_id');
  for (const name of idColumns) expect(after[name], name).toBe('C');

  const charColumns = await connection.query<{ name: string; collation: string }>(
    `SELECT table_name || '.' || column_name AS name, collation_name AS collation
     FROM information_schema.columns
     WHERE table_schema = 'public' AND data_type = 'character' AND character_maximum_length = 26`,
  );
  for (const column of charColumns.rows) expect(column.collation, column.name).toBe('C');

  expect(after['users.name']).toBe('rr_ci');
  expect(after['users.username']).toBe('rr_ci');
  expect(after['users.email']).toBe('rr_ci');
  expect(after['tasks.title']).toBe('rr_ci');
  expect(after['tasks.position']).toBe('C');
});

test('an id in another case no longer matches, while names still ignore case and accents', async () => {
  const byLowerCaseId = await connection.query('SELECT id FROM tasks WHERE id = $1', [
    ids.logo.toLowerCase(),
  ]);
  const byFoldedName = await connection.query('SELECT id FROM teams WHERE name = $1', ['CRIACAO']);

  expect(byLowerCaseId.rowCount).toBe(0);
  expect(byFoldedName.rows).toEqual([{ id: ids.team }]);
});

test('the rows and the foreign keys survive, and the foreign keys still refuse orphans', async () => {
  const orphan = connection.query(
    'INSERT INTO task_tags (task_id, tag_id, created_at) VALUES ($1, $2, now())',
    [newId(), ids.tag],
  );

  await expect(orphan).rejects.toMatchObject({ code: '23503' });
  expect(await countForeignKeys()).toBe(before.foreignKeys);
  const counted = await connection.query<{ tasks: string; time: string; notes: string }>(
    `SELECT (SELECT count(*) FROM tasks) AS tasks, (SELECT count(*) FROM time_entries) AS time,
            (SELECT count(*) FROM notifications) AS notes`,
  );
  expect(counted.rows[0]).toEqual({ tasks: '2', time: '2', notes: '1' });
});

test('the running timer keeps its person and still allows one running timer per person', async () => {
  const running = await connection.query(
    'SELECT id, running_user_id FROM time_entries WHERE running_user_id IS NOT NULL',
  );
  const second = connection.query(
    `INSERT INTO time_entries (id, company_id, task_id, user_id, source, started_at, worked_on,
       duration_seconds, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'timer', now(), '2026-11-30', 0, now(), now())`,
    [newId(), ids.company, ids.logoReview, ids.bruno],
  );

  expect(running.rows).toEqual([{ id: ids.runningTime, running_user_id: ids.bruno }]);
  await expect(second).rejects.toMatchObject({ code: '23505' });
});

test('every view comes back with the same definition, the same rows and its grants', async () => {
  const after = await reportViews();
  const granted = await connection.query<{ allowed: boolean }>(
    `SELECT has_table_privilege($1, 'report_tasks', 'SELECT') AS allowed`,
    [readerRole],
  );
  // The one change the migration makes: a token's raw id, shown when the token is gone, is read
  // as rr_ci beside the token's name.
  const tokenFallback = /COALESCE\((\w+)\.name, (\w+)\.actor_id\)/g;
  const changedViews = Object.keys(before.views).filter((name) =>
    before.views[name]!.definition.match(tokenFallback),
  );

  expect(changedViews.sort()).toEqual([
    'report_column_rule_bypasses',
    'report_task_history',
    'report_task_reopenings',
  ]);
  expect(Object.keys(after)).toEqual(Object.keys(before.views));
  expect(Object.keys(after).length).toBeGreaterThanOrEqual(31);
  for (const name of Object.keys(before.views)) {
    const expected = before.reparsedViews[name]!.replace(
      tokenFallback,
      'COALESCE($1.name, ($2.actor_id COLLATE rr_ci))',
    );
    expect(after[name]!.definition, name).toBe(expected);
    expect(after[name]!.rows, name).toEqual(before.views[name]!.rows);
  }
  expect(before.views['report_tasks']!.rows).toHaveLength(2);
  expect(before.views['report_time_entries']!.rows).toHaveLength(2);
  expect(granted.rows[0]!.allowed).toBe(true);
});
