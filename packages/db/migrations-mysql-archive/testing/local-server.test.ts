import { createServer } from 'node:net';
import { join } from 'node:path';
import mysql from 'mysql2/promise';
import { INITIALIZE_TIMEOUT_MS } from './mysql-initialize.js';
import { useTempDir } from './temp-dirs-vitest.js';
import { startLocalMysql } from './testing.js';

// Starting, initialising and stopping a real mysqld several times. Each test initialises a fresh
// data folder, and initialises on one machine take turns (mysql-initialize.ts): with several
// sessions testing at once, one waits for the others' initialises, then may itself use its two
// attempts. A fixed 300 s failed main three times on 2026-11-29 while seven sessions ran tests, so
// the limit is two initialises' worth of time to wait for, two of its own, and a few minutes for
// the starts and stops.
const SLOW = 4 * INITIALIZE_TIMEOUT_MS + 180_000;

const folder = useTempDir('local-mysql', { per: 'file' });

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address
          ? resolve(address.port)
          : reject(new Error('no port')),
      );
    });
  });
}

async function query<T>(url: string, statement: string): Promise<T[]> {
  const connection = await mysql.createConnection({ uri: url });
  try {
    const [rows] = await connection.query(statement);
    return rows as T[];
  } finally {
    await connection.end();
  }
}

async function refusesConnections(url: string): Promise<boolean> {
  try {
    await query(url, 'SELECT 1');
    return false;
  } catch {
    return true;
  }
}

test(
  'with a dataDir the data survives a stop and a new start, and stop leaves no server running',
  async () => {
    const dataDir = join(folder.path, 'data');
    const port = await freePort();

    const first = await startLocalMysql({ dataDir, port });
    expect(first.url).toBe(`mysql://root@127.0.0.1:${port}/rr`);
    expect(first.reused).toBe(false);
    await query(first.url, 'CREATE TABLE notes (id INT PRIMARY KEY, body VARCHAR(100))');
    await query(first.url, "INSERT INTO notes VALUES (1, 'Revisão – ação 🚀')");
    await first.stop();
    expect(await refusesConnections(first.url)).toBe(true);

    const second = await startLocalMysql({ dataDir, port });
    try {
      const rows = await query<{ body: string }>(second.url, 'SELECT body FROM notes');
      expect(rows).toEqual([{ body: 'Revisão – ação 🚀' }]);
      const [settings] = await query<Record<string, string>>(
        second.url,
        'SELECT @@collation_database AS collation, @@global.time_zone AS tz, @@bind_address AS bind',
      );
      expect(settings).toEqual({
        collation: 'utf8mb4_0900_ai_ci',
        tz: '+00:00',
        bind: '127.0.0.1',
      });

      // A server already running from this folder (say, a crashed `pnpm dev` left it) is reused.
      const again = await startLocalMysql({ dataDir, port });
      expect(again.url).toBe(second.url);
      expect(again.reused).toBe(true);
    } finally {
      await second.stop();
    }
    expect(await refusesConnections(second.url)).toBe(true);
  },
  SLOW,
);

test(
  'refuses a port that another MySQL server is using, and leaves that server alone',
  async () => {
    const port = await freePort();
    const owner = await startLocalMysql({ dataDir: join(folder.path, 'owner'), port });
    try {
      await expect(startLocalMysql({ dataDir: join(folder.path, 'other'), port })).rejects.toThrow(
        /port .* another MySQL/,
      );
      await expect(query(owner.url, 'SELECT 1 AS ok')).resolves.toEqual([{ ok: 1 }]);
    } finally {
      await owner.stop();
    }
  },
  SLOW,
);
