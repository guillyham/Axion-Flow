// Migration 0021_chain_rules_reach_existing_tasks on a database that already has tasks: the ones
// whose steps are their own (changed by hand, planned on the task they came from, or sent with them)
// stay out of the board's rule, the others follow it, and every board with rules waits for the
// worker, in the name of whoever saved them last.
import { randomBytes } from 'node:crypto';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '@rr/shared';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createDb, type Db } from './client.js';
import { migrationsFolder } from './migrate.js';
import { useTempDir } from './temp-dirs-vitest.js';

const MIGRATION = '0021_chain_rules_reach_existing_tasks';
const databaseName = `rr_chain_rules_reach_${randomBytes(6).toString('hex')}`;
const earlier = useTempDir('chain-rules-reach-migrations', { per: 'file' });
const throughIt = useTempDir('chain-rules-reach-migrations-through', { per: 'file' });

const ids = {
  company: newId(),
  profile: newId(),
  ana: newId(),
  bruno: newId(),
  ruled: newId(),
  plain: newId(),
  type: newId(),
};
const step = { id: newId(), typeId: ids.type, maxDurationMinutes: null };

/** Each task by its title, with the event that tells where its steps came from. */
const histories: Record<string, { type: string; payload: object } | null> = {
  'sem histórico': null,
  // From Runrun.it: the import brings no steps, so the board's rule gives them.
  importada: {
    type: 'task.imported',
    payload: { before: null, after: { title: 'importada', typeId: ids.type } },
  },
  'sem a automação': { type: 'task.created', payload: { appliedChainRule: false, after: {} } },
  'com a automação': {
    type: 'task.created',
    payload: { appliedChainRule: true, after: { followups: [step] } },
  },
  'etapas enviadas': {
    type: 'task.created',
    payload: { appliedChainRule: false, after: { followups: [step] } },
  },
  'mudada à mão': {
    type: 'task.chain_set',
    payload: { before: [step], after: [], round: 1 },
  },
  'planejada na origem': { type: 'task.chain_set', payload: { before: [], after: [step] } },
  'mudou de tipo': { type: 'task.chain_set', payload: { before: [step], after: [step] } },
};

let admin: Client;
let db: Db;
let connection: Client;

/** The migrations with the journal ending `extra` entries after this one's place. */
async function migrateTo(path: string, extra: 0 | 1): Promise<void> {
  await cp(migrationsFolder, path, { recursive: true });
  const journalPath = join(path, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] };
  const cut = journal.entries.findIndex((entry) => entry.tag === MIGRATION);
  journal.entries = journal.entries.slice(0, cut + extra);
  await writeFile(journalPath, JSON.stringify(journal));
  await migrate(db, {
    migrationsFolder: path,
    migrationsSchema: 'public',
    migrationsTable: '__drizzle_migrations',
  });
}

async function addEvent(type: string, entity: [string, string], actorId: string, payload: object) {
  await connection.query(
    `INSERT INTO events
       (id, company_id, type, entity_type, entity_id, actor_type, actor_id, payload, occurred_at)
     VALUES ($1, $2, $3, $4, $5, 'user', $6, $7, now())`,
    [newId(), ids.company, type, ...entity, actorId, JSON.stringify(payload)],
  );
}

// Plain SQL rather than today's schema: the database stops before the migration.
async function fillCompany(): Promise<void> {
  await connection.query(
    `INSERT INTO companies (id, name, timezone, created_at, updated_at)
     VALUES ($1, 'Agência Fluxo', 'America/Sao_Paulo', now(), now())`,
    [ids.company],
  );
  await connection.query(
    `INSERT INTO permission_profiles
       (id, company_id, name, description, built_in_role, created_at, updated_at)
     VALUES ($1, $2, 'Administrador (P.O.)', 'Pode tudo', 'admin', now(), now())`,
    [ids.profile, ids.company],
  );
  await connection.query(
    `INSERT INTO users (id, company_id, username, name, role, profile_id, created_at, updated_at)
     VALUES ($1, $3, 'ana', 'Ana Souza', 'admin', $4, now(), now()),
            ($2, $3, 'bruno', 'Bruno Lima', 'admin', $4, now(), now())`,
    [ids.ana, ids.bruno, ids.company, ids.profile],
  );
  await connection.query(
    `INSERT INTO task_types (id, company_id, name, created_at, updated_at)
     VALUES ($1, $2, 'Implementação Web', now(), now())`,
    [ids.type, ids.company],
  );
  for (const [boardId, name] of [
    [ids.ruled, 'Com regra'],
    [ids.plain, 'Sem regra'],
  ]) {
    await connection.query(
      `INSERT INTO boards (id, company_id, name, created_at, updated_at)
       VALUES ($1, $2, $3, now(), now())`,
      [boardId, ids.company, name],
    );
  }
  const stageId = newId();
  await connection.query(
    `INSERT INTO board_stages
       (id, company_id, board_id, name, position, is_fixed, created_at, updated_at)
     VALUES ($1, $2, $3, 'Backlog', 'a0', true, now(), now())`,
    [stageId, ids.company, ids.ruled],
  );
  await connection.query(
    `INSERT INTO board_chain_rules
       (id, company_id, board_id, trigger_type_id, position, type_id, created_at)
     VALUES ($1, $2, $3, $4, 0, $4, now())`,
    [newId(), ids.company, ids.ruled, ids.type],
  );
  const saved = { before: [], after: [] };
  await addEvent('board.chain_rules_set', ['board', ids.ruled], ids.ana, saved);
  await addEvent('board.chain_rules_set', ['board', ids.ruled], ids.bruno, saved);

  for (const [index, [title, history]] of Object.entries(histories).entries()) {
    const taskId = newId();
    await connection.query(
      `INSERT INTO tasks (id, company_id, number, title, board_id, stage_id, type_id, position,
                          created_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), now())`,
      [taskId, ids.company, index + 1, title, ids.ruled, stageId, ids.type, `a${index}`, ids.ana],
    );
    if (history) await addEvent(history.type, ['task', taskId], ids.ana, history.payload);
  }
}

beforeAll(async () => {
  const serverUrl = new URL(process.env.RR_TEST_POSTGRES_URL!);
  serverUrl.pathname = '/postgres';
  admin = new Client({ connectionString: serverUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}" TEMPLATE template0`);
  const databaseUrl = new URL(serverUrl);
  databaseUrl.pathname = '/' + databaseName;
  db = createDb(databaseUrl.toString());
  connection = new Client({ connectionString: databaseUrl.toString() });
  await connection.connect();
  await migrateTo(earlier.path, 0);
  await fillCompany();
  await migrateTo(throughIt.path, 1);
}, 120_000);

afterAll(async () => {
  await connection?.end();
  await db?.$client.end();
  await admin?.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  await admin?.end();
});

test('only the tasks whose steps are their own stay out of the board’s rule', async () => {
  const { rows } = await connection.query<{ title: string }>(
    'SELECT title FROM tasks WHERE NOT follows_board_chain_rule ORDER BY number',
  );
  expect(rows.map((row) => row.title)).toEqual([
    'etapas enviadas',
    'mudada à mão',
    'planejada na origem',
  ]);
});

test('each board with rules waits for the worker, for whoever saved them last', async () => {
  const { rows } = await connection.query(
    'SELECT board_id, company_id, requested_by FROM board_chain_rule_updates',
  );
  expect(rows).toEqual([{ board_id: ids.ruled, company_id: ids.company, requested_by: ids.bruno }]);
});
