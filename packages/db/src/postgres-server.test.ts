// Native PostgreSQL must support actual concurrent locks; PGlite is evaluated separately for vectors.
import { Client } from 'pg';
import { spawn, type SpawnOptions } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { binariesInFolder, freePort, startLocalPostgres } from './postgres-server.js';
import { tempDirForThisTest } from './temp-dirs-vitest.js';
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});
test('native PostgreSQL 17 or newer has ICU, contrib extensions and real independent row locks with hidden helpers', async () => {
  const server = await startLocalPostgres();
  const first = new Client({ connectionString: server.url });
  const second = new Client({ connectionString: server.url });
  try {
    await Promise.all([first.connect(), second.connect()]);
    const version = await first.query('SHOW server_version_num');
    expect(Number(version.rows[0].server_version_num)).toBeGreaterThanOrEqual(170000);
    await first.query(
      "CREATE COLLATION rr_test_ci (provider = icu, locale = 'und-u-ks-level1', deterministic = false)",
    );
    expect(
      (await first.query("SELECT 'João' COLLATE rr_test_ci = 'joao' AS equal")).rows[0].equal,
    ).toBe(true);
    await first.query(
      'CREATE EXTENSION unaccent; CREATE EXTENSION pg_trgm; CREATE TABLE row_lock_test (id integer PRIMARY KEY); INSERT INTO row_lock_test VALUES (1)',
    );
    await first.query('BEGIN; SELECT * FROM row_lock_test WHERE id=1 FOR UPDATE');
    await expect(
      second.query('SELECT * FROM row_lock_test WHERE id=1 FOR UPDATE NOWAIT'),
    ).rejects.toMatchObject({ code: '55P03' });
    await first.query('ROLLBACK');
    expect(
      (await second.query('SELECT * FROM row_lock_test WHERE id=1 FOR UPDATE NOWAIT')).rowCount,
    ).toBe(1);
    const calls = vi
      .mocked(spawn)
      .mock.calls.filter((call) => /^(initdb|postgres|pg_ctl)/.test(basename(String(call[0]))));
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.every((call) => (call[2] as SpawnOptions).windowsHide === true)).toBe(true);
    console.log(
      'NATIVE_PG_EXTENSIONS',
      (
        await first.query(
          "SELECT name FROM pg_available_extensions WHERE name IN ('vector','unaccent','pg_trgm') ORDER BY name",
        )
      ).rows,
    );
  } finally {
    await Promise.all([first.end(), second.end()]);
    await server.stop();
  }
});
test('PGlite loads pgvector and HNSW, but is not used to simulate concurrent sessions', async () => {
  const db = new PGlite({ extensions: { vector } });
  try {
    await db.exec(
      `CREATE EXTENSION vector; CREATE TABLE chunks (id integer, embedding vector(3)); CREATE INDEX chunks_hnsw ON chunks USING hnsw (embedding vector_cosine_ops); INSERT INTO chunks VALUES (1, '[1,0,0]'), (2, '[0,1,0]')`,
    );
    expect(
      (
        await db.query<{ id: number }>(
          "SELECT id FROM chunks ORDER BY embedding <=> '[1,0,0]' LIMIT 1",
        )
      ).rows,
    ).toEqual([{ id: 1 }]);
    const version = await db.query<{ server_version_num: string }>('SHOW server_version_num');
    expect(Math.floor(Number(version.rows[0]?.server_version_num) / 10000)).toBe(17);
  } finally {
    await db.close();
  }
});

// Regression: the dev app's PostgreSQL was started detached, which on Windows means without any
// console, so each of its processes opened a black window; closing one made the server restart them
// all, and the windows came back.
test('the dev PostgreSQL has a hidden console its processes share, so none opens a window', async () => {
  vi.mocked(spawn).mockClear();
  const dataDir = join(await tempDirForThisTest('pg-dev-data'), 'postgres');
  const dev = await startLocalPostgres({ dataDir, port: await freePort() });
  try {
    const server = vi
      .mocked(spawn)
      .mock.calls.find((call) => /^postgres/.test(basename(String(call[0]))));
    expect(server?.[2]).toMatchObject({
      windowsHide: true,
      // Elsewhere it still leaves the terminal's process group, so Ctrl+C does not reach it.
      detached: process.platform !== 'win32',
    });
  } finally {
    await dev.stop();
  }
}, 60_000);

test('a chosen PostgreSQL folder without its binaries is refused with the missing path', async () => {
  const emptyFolder = await tempDirForThisTest('pg-bin');

  expect(() => binariesInFolder(emptyFolder)).toThrow('RR_TEST_POSTGRES_BIN_DIR has no');
});

test('a data folder from another PostgreSQL release is refused and left untouched', async () => {
  const dataDir = await tempDirForThisTest('pg-old-data');
  await writeFile(join(dataDir, 'PG_VERSION'), '16\n');

  await expect(startLocalPostgres({ dataDir, port: await freePort() })).rejects.toThrow(
    'cannot open a PostgreSQL 16 data directory',
  );
  expect(await readFile(join(dataDir, 'PG_VERSION'), 'utf8')).toBe('16\n');
});

test('extra server settings apply to that start, so the scale simulation can load pg_stat_statements', async () => {
  const server = await startLocalPostgres({
    settings: { shared_preload_libraries: 'pg_stat_statements', work_mem: '12MB' },
  });
  const client = new Client({ connectionString: server.url });
  try {
    await client.connect();
    expect((await client.query('SHOW work_mem')).rows[0].work_mem).toBe('12MB');
    await client.query('CREATE EXTENSION pg_stat_statements');
    await client.query('SELECT 1');
    const recorded = await client.query('SELECT count(*)::int AS count FROM pg_stat_statements');
    expect(recorded.rows[0].count).toBeGreaterThan(0);
  } finally {
    await client.end();
    await server.stop();
  }
}, 60_000);
