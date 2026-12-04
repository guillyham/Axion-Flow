// Regression: createTestDb() ran every migration for every test database. With six migrations
// and many suites in parallel on one server a call took over 30 s, and a test that created its
// database in the test body timed out (server-check.test.ts). createTestDb() now copies a
// template migrated once; these tests keep the copy identical to a migrated database and keep
// migrations off the per-database path.
import { randomBytes } from 'node:crypto';
import { newId } from '@rr/shared';
import mysql, { type Connection, type RowDataPacket } from 'mysql2/promise';
import { createDb } from './client.js';
import * as migrate from './migrate.js';
import { companies } from './schema/index.js';
import { createTestDb } from './testing.js';

vi.mock('./migrate.js', { spy: true });

const serverUrl = () => process.env.RR_TEST_MYSQL_URL!;

async function onServer<T>(run: (c: Connection) => Promise<T>): Promise<T> {
  const connection = await mysql.createConnection({ uri: serverUrl() });
  try {
    return await run(connection);
  } finally {
    await connection.end();
  }
}

async function rows(c: Connection, statement: string, values: unknown[] = []) {
  const [result] = await c.query<RowDataPacket[]>(statement, values);
  return result.map((row) => ({ ...row }));
}

/** Everything about a database's structure and contents that tests could depend on. */
async function describeDatabase(name: string) {
  return onServer(async (c) => {
    const s = [name];
    const tables = await rows(
      c,
      `SELECT TABLE_NAME, ENGINE, TABLE_COLLATION, CREATE_OPTIONS, TABLE_COMMENT
       FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`,
      s,
    );
    const createTable: Record<string, string> = {};
    const contents: Record<string, unknown[]> = {};
    for (const { TABLE_NAME: table } of tables) {
      const [created] = await rows(c, `SHOW CREATE TABLE \`${name}\`.\`${table}\``);
      createTable[table] = String(created!['Create Table']).replace(/ AUTO_INCREMENT=\d+/, '');
      contents[table] = await rows(c, `SELECT * FROM \`${name}\`.\`${table}\` ORDER BY 1`);
    }
    const [autoIncrement] = await rows(
      c,
      `SELECT AUTO_INCREMENT FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = '__drizzle_migrations'`,
      s,
    );
    return {
      tables,
      createTable,
      contents,
      autoIncrement,
      columns: await rows(
        c,
        `SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, COLUMN_DEFAULT, IS_NULLABLE,
                COLUMN_TYPE, CHARACTER_SET_NAME, COLLATION_NAME, EXTRA, GENERATION_EXPRESSION,
                COLUMN_COMMENT
         FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?
         ORDER BY TABLE_NAME, ORDINAL_POSITION`,
        s,
      ),
      indexes: await rows(
        c,
        `SELECT TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME, NON_UNIQUE, SUB_PART,
                COLLATION, INDEX_TYPE, IS_VISIBLE, EXPRESSION
         FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ?
         ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
        s,
      ),
      foreignKeys: await rows(
        c,
        `SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.COLUMN_NAME, k.ORDINAL_POSITION,
                k.REFERENCED_TABLE_SCHEMA = k.TABLE_SCHEMA AS sameSchema,
                k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.UPDATE_RULE, r.DELETE_RULE
         FROM information_schema.KEY_COLUMN_USAGE k
         JOIN information_schema.REFERENTIAL_CONSTRAINTS r
           ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
         WHERE k.TABLE_SCHEMA = ?
         ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION`,
        s,
      ),
      checks: await rows(
        c,
        `SELECT t.TABLE_NAME, t.CONSTRAINT_NAME, t.CONSTRAINT_TYPE, cc.CHECK_CLAUSE
         FROM information_schema.TABLE_CONSTRAINTS t
         LEFT JOIN information_schema.CHECK_CONSTRAINTS cc
           ON cc.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND cc.CONSTRAINT_NAME = t.CONSTRAINT_NAME
         WHERE t.TABLE_SCHEMA = ? ORDER BY t.TABLE_NAME, t.CONSTRAINT_NAME`,
        s,
      ),
      // The definition names the database's own tables; without that name both read the same.
      views: await rows(
        c,
        `SELECT TABLE_NAME, REPLACE(VIEW_DEFINITION, CONCAT('\`', ?, '\`.'), '') AS definition,
                CHECK_OPTION, IS_UPDATABLE, SECURITY_TYPE, CHARACTER_SET_CLIENT, COLLATION_CONNECTION
         FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`,
        [name, name],
      ),
      others: await rows(
        c,
        `SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?
         UNION ALL SELECT ROUTINE_NAME FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ?`,
        [name, name],
      ),
      functions: await rows(
        c,
        "SELECT ROUTINE_NAME, REPLACE(ROUTINE_DEFINITION, CONCAT('`', ?, '`.'), '') AS definition, DATA_TYPE, SQL_DATA_ACCESS, SECURITY_TYPE FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_TYPE = 'FUNCTION' ORDER BY ROUTINE_NAME",
        [name, name],
      ),
      database: await rows(
        c,
        `SELECT DEFAULT_CHARACTER_SET_NAME, DEFAULT_COLLATION_NAME
         FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?`,
        s,
      ),
    };
  });
}

test('createTestDb() gives exactly the database runMigrations gives', async () => {
  const name = `rr_test_migrated_${randomBytes(8).toString('hex')}`;
  await onServer((c) =>
    c.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`),
  );
  const url = new URL(serverUrl());
  url.pathname = `/${name}`;
  const migrated = createDb(url.toString());
  const copy = await createTestDb();
  try {
    await migrate.runMigrations(migrated);
    const expected = await describeDatabase(name);
    const actual = await describeDatabase(new URL(copy.url).pathname.slice(1));

    expect(Object.keys(expected.createTable).length).toBeGreaterThan(10);
    expect(expected.views.map((view) => view.TABLE_NAME)).toContain('report_tasks');
    expect(expected.functions.map((routine) => routine.ROUTINE_NAME)).toContain(
      'counted_timer_seconds',
    );
    expect(expected.contents.__drizzle_migrations!.length).toBeGreaterThan(0);
    expect(actual).toEqual(expected);
    // And drizzle sees nothing left to apply.
    await expect(migrate.runMigrations(copy.db)).resolves.toBeUndefined();
    expect(await describeDatabase(new URL(copy.url).pathname.slice(1))).toEqual(expected);
  } finally {
    await migrated.$client.end();
    await onServer((c) => c.query(`DROP DATABASE IF EXISTS \`${name}\``));
    await copy.drop();
  }
});

test('createTestDb() does not run migrations for each database', async () => {
  // The first call may build the template (when the globalSetup did not); later calls copy it.
  const first = await createTestDb();
  await first.drop();
  const runMigrations = vi.mocked(migrate.runMigrations);
  runMigrations.mockClear();

  const made = [];
  for (let i = 0; i < 3; i++) made.push(await createTestDb());
  try {
    expect(runMigrations).not.toHaveBeenCalled();
  } finally {
    await Promise.all(made.map((t) => t.drop()));
  }
});

test('a database from createTestDb() is empty apart from the migration records and isolated', async () => {
  const a = await createTestDb();
  const b = await createTestDb();
  try {
    expect(a.url).not.toBe(b.url);
    await a.db.insert(companies).values({ id: newId(), name: 'A', timezone: 'UTC' });
    const [inB] = await b.db.$client.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM companies');
    expect(inB[0]!.n).toBe(0);
  } finally {
    await a.drop();
    await b.drop();
  }
});
