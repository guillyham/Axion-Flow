import { createServer } from 'node:net';
import { join } from 'node:path';
import { writeFile, mkdir } from 'node:fs/promises';
import { Client } from 'pg';
import { makeTempDir, removeTempDir } from './temp-dirs.js';
import { startLocalPostgres } from './postgres-server.js';
import { createTestDb } from './testing.js';

test('parallel template clones isolate writes and concurrent connections', async () => {
  const copies = await Promise.all(Array.from({ length: 4 }, () => createTestDb()));
  try {
    await Promise.all(
      copies.map(async ({ db }, index) => {
        await db.$client.query('CREATE TABLE isolation_check (value integer)');
        await db.$client.query('INSERT INTO isolation_check VALUES ($1)', [index]);
      }),
    );
    for (const [index, { db }] of copies.entries())
      expect((await db.$client.query('SELECT value FROM isolation_check')).rows).toEqual([
        { value: index },
      ]);
  } finally {
    await Promise.all(copies.map((c) => c.drop()));
  }
});

async function unusedPort() {
  const listener = createServer();
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = (listener.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}
test('persistent data survives restart and a reused handle cannot stop its owner', async () => {
  const parent = await makeTempDir('pg-lifecycle');
  let owned: Awaited<ReturnType<typeof startLocalPostgres>> | undefined;
  let client: Client | undefined;
  try {
    const dataDir = join(parent, 'data'),
      port = await unusedPort();
    owned = await startLocalPostgres({ dataDir, port });
    client = new Client({ connectionString: owned.url });
    await client.connect();
    await client.query('CREATE TABLE persisted (value integer); INSERT INTO persisted VALUES (42)');
    const reused = await startLocalPostgres({ dataDir, port });
    expect(reused.reused).toBe(true);
    await reused.stop();
    expect((await client.query('SELECT value FROM persisted')).rows).toEqual([{ value: 42 }]);
    await client.end();
    client = undefined;
    await owned.stop();
    owned = undefined;
    owned = await startLocalPostgres({ dataDir, port });
    client = new Client({ connectionString: owned.url });
    await client.connect();
    expect((await client.query('SELECT value FROM persisted')).rows).toEqual([{ value: 42 }]);
  } finally {
    await client?.end();
    await owned?.stop();
    await removeTempDir(parent);
  }
}, 180000);
test('a stale pid file cannot authorize reuse or stopping a foreign listener', async () => {
  const parent = await makeTempDir('pg-foreign-port');
  const listener = createServer((socket) => socket.destroy());
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = (listener.address() as { port: number }).port;
  try {
    await writeFile(join(parent, 'postmaster.pid'), `123\n${parent}\n0\n${port}\n`);
    await writeFile(join(parent, 'rr-local-password'), 'not-the-listeners-password');
    await expect(startLocalPostgres({ dataDir: parent, port })).rejects.toThrow('occupied');
    expect(listener.listening).toBe(true);
  } finally {
    await new Promise<void>((resolve) => listener.close(() => resolve()));
    await removeTempDir(parent);
  }
});
test('nonempty uninitialized directories are preserved', async () => {
  const parent = await makeTempDir('pg-preserve');
  try {
    const dataDir = join(parent, 'data');
    await mkdir(dataDir);
    await writeFile(join(dataDir, 'keep.txt'), 'keep');
    await expect(startLocalPostgres({ dataDir, port: await unusedPort() })).rejects.toThrow(
      'not empty',
    );
  } finally {
    await removeTempDir(parent);
  }
});
