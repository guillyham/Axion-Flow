// Regression: on Windows, running the tests from an app without a console (the Claude desktop app)
// opened a black console window for the test MySQL, because mysql-memory-server spawns mysqld
// without `windowsHide`. The throwaway server is started by our own code, which hides it.
import { spawn, type SpawnOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { basename, join, relative } from 'node:path';
import mysql from 'mysql2/promise';
import { tempDirForThisTest } from './temp-dirs-vitest.js';
import { startLocalMysql } from './testing.js';

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

// Initialising and starting a real mysqld: slow on a slow disk.
const SLOW = 300_000;

const mysqldSpawns = () =>
  vi
    .mocked(spawn)
    .mock.calls.filter((call) => basename(String(call[0])).startsWith('mysqld'))
    .map((call) => ({
      args: call[1] as string[],
      options: call[2] as SpawnOptions | undefined,
    }));

beforeEach(() => {
  vi.mocked(spawn).mockClear();
});

const freePort = () =>
  new Promise<number>((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });

test(
  'the throwaway test MySQL is spawned hidden, and stop removes it and its temporary folder',
  async () => {
    const tempParent = await tempDirForThisTest('throwaway-parent');
    const server = await startLocalMysql({ tempParent });
    let dataDir = '';
    try {
      const calls = mysqldSpawns();
      // --initialize-insecure and the server itself.
      expect(calls).toHaveLength(2);
      for (const call of calls) expect(call.options?.windowsHide).toBe(true);

      const connection = await mysql.createConnection({ uri: server.url });
      try {
        const [rows] = await connection.query(
          `SELECT DATABASE() AS db, @@datadir AS dir, @@global.time_zone AS tz,
           @@global.innodb_file_per_table AS filePerTable`,
        );
        const [row] = rows as { db: string; dir: string; tz: string; filePerTable: number }[];
        expect(row).toMatchObject({ db: 'rr', tz: '+00:00', filePerTable: 0 });
        dataDir = row!.dir;
      } finally {
        await connection.end();
      }
    } finally {
      await server.stop();
    }
    await expect(mysql.createConnection({ uri: server.url })).rejects.toThrow();
    // <tempParent>/rr-test-mysql-p<pid>-<random>/data, and nothing of it is left.
    expect(relative(tempParent, dataDir).split(/[\/]/)[0]).toMatch(
      new RegExp(`^rr-test-mysql-p${process.pid}-`),
    );
    expect(existsSync(dataDir)).toBe(false);
    expect(await readdir(tempParent)).toEqual([]);
  },
  SLOW,
);

// On Windows mysqld is by default a monitor that starts the server as a second process, which
// opens a window of its own when the monitor has no console.
test(
  'the pnpm dev MySQL is one hidden process',
  async () => {
    const dir = await tempDirForThisTest('hidden-mysql');
    const server = await startLocalMysql({ dataDir: join(dir, 'data'), port: await freePort() });
    await server.stop();
    const calls = mysqldSpawns();
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call.options?.windowsHide).toBe(true);
    expect(calls[1]!.args.includes('--no-monitor')).toBe(process.platform === 'win32');
  },
  SLOW,
);

test(
  'stopping a reused MySQL handle leaves the original app database running',
  async () => {
    const dir = await tempDirForThisTest('borrowed-mysql');
    const options = { dataDir: join(dir, 'data'), port: await freePort() };
    const owner = await startLocalMysql(options);
    try {
      const borrowed = await startLocalMysql(options);
      expect(borrowed.reused).toBe(true);
      await borrowed.stop();
      const connection = await mysql.createConnection({ uri: owner.url });
      try {
        const [rows] = await connection.query('SELECT 1 AS available');
        expect(rows).toEqual([{ available: 1 }]);
      } finally {
        await connection.end();
      }
    } finally {
      await owner.stop();
    }
  },
  SLOW,
);

test(
  'overlapping persistent starts reuse one mysqld instead of opening the same files twice',
  async () => {
    const dir = await tempDirForThisTest('racing-mysql');
    const options = { dataDir: join(dir, 'data'), port: await freePort() };
    const initialized = await startLocalMysql(options);
    await initialized.stop();
    vi.mocked(spawn).mockClear();
    const starts = await Promise.allSettled([startLocalMysql(options), startLocalMysql(options)]);
    try {
      expect(starts.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
      const servers = starts.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
      );
      expect(servers.map((server) => server.reused).sort()).toEqual([false, true]);
      expect(mysqldSpawns()).toHaveLength(1);
    } finally {
      for (const result of starts) if (result.status === 'fulfilled') await result.value.stop();
    }
  },
  SLOW,
);
