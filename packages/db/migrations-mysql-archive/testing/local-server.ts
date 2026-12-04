// Runs mysqld for development and tests. Dev only: never imported by production code.
//
// The binary is the one mysql-memory-server downloads (<temp dir>/mysqlmsn/binaries/<version>),
// but we start it ourselves: that package spawns mysqld without `windowsHide`, which on Windows
// opens a console window when the parent has none, and it takes no spawn options. Both servers
// here are initialised with `--initialize-insecure` (root@localhost with no password), listen on
// 127.0.0.1 only and are always spawned hidden.
//
// The initialise step (mysql-initialize.ts) has a time limit and one retry, because it once hung
// for over half an hour on Windows with nothing timing out.
//
// startPersistentMysql (`pnpm dev`): data in a folder of ours, kept across restarts, stopped with
// SQL `SHUTDOWN` so InnoDB closes cleanly. mysqld runs detached: Ctrl+C in the terminal does not
// reach it, so the caller decides when it stops. If the caller dies without calling stop(), the
// server keeps running; the next start on the same folder and port finds it and reuses it.
//
// startThrowawayMysql (tests): data in a new temporary folder (temp-dirs.ts) on a free port;
// stop(), a failed start or the exit of this process kills the server and deletes the folder. A
// process killed too hard for its exit handler leaves the folder, for the next run's sweep.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rmdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import mysql from 'mysql2/promise';
import { onExit } from 'signal-exit';
import { initializeDataDir } from './mysql-initialize.js';
import { withMachineLock } from './machine-lock.js';
import { makeTempDir, removeTempDir, removeTempDirSync } from './temp-dirs.js';

export type PersistentMysqlOptions = {
  /** The data folder. Created and initialised on the first start. */
  dataDir: string;
  port: number;
  version: string;
  databaseName: string;
  /** Downloads the binary, when it is not there yet. */
  download: () => Promise<void>;
};

// On Windows mysqld is by default a monitor process that starts the server as its child. That child
// opens a console window of its own under a detached monitor, and survives the monitor being killed.
const NO_MONITOR = process.platform === 'win32' ? ['--no-monitor'] : [];
const START_TIMEOUT_MS = 180_000;
const STOP_TIMEOUT_MS = 120_000;
// Another program can take the free port before mysqld binds it.
const PORT_ATTEMPTS = 5;

function binaryPath(version: string): string {
  const exe = process.platform === 'win32' ? 'mysqld.exe' : 'mysqld';
  return join(tmpdir(), 'mysqlmsn', 'binaries', version, 'mysql', 'bin', exe);
}

/** The same folder, however MySQL or the caller spells it. */
function samePath(a: string, b: string): boolean {
  const norm = (p: string) => {
    const n = resolve(p).replace(/[\\/]+$/, '');
    return process.platform === 'win32' ? n.toLowerCase() : n;
  };
  return norm(a) === norm(b);
}

type Probe = { state: 'free' } | { state: 'ours' } | { state: 'other'; why: string };

async function probe(port: number, dataDir: string): Promise<Probe> {
  let connection;
  try {
    connection = await mysql.createConnection({
      host: '127.0.0.1',
      port,
      user: 'root',
      connectTimeout: 3_000,
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'ECONNREFUSED') return { state: 'free' };
    return { state: 'other', why: (error as Error).message };
  }
  try {
    const [rows] = await connection.query('SELECT @@datadir AS dir');
    const dir = (rows as { dir: string }[])[0]?.dir ?? '';
    return samePath(dir, dataDir)
      ? { state: 'ours' }
      : { state: 'other', why: `its data is in ${dir}` };
  } finally {
    await connection.end();
  }
}

async function errorLogTail(dataDir: string): Promise<string> {
  try {
    return (await readFile(join(dataDir, 'error.log'), 'utf8')).split('\n').slice(-15).join('\n');
  } catch {
    return '(no error log)';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function ensureBinary(version: string, download: () => Promise<void>): Promise<string> {
  const binary = binaryPath(version);
  if (!existsSync(binary)) await download();
  if (!existsSync(binary)) {
    throw new Error(`No MySQL ${version} binary at ${binary} after the download`);
  }
  return binary;
}

/** Resolves once the server on `port` with its data in `dataDir` accepts connections. */
async function waitUntilReady(
  child: ChildProcess,
  port: number,
  dataDir: string,
): Promise<'ready' | 'exited'> {
  let gone = false;
  let failed: Error | undefined;
  child.once('exit', () => (gone = true));
  child.once('error', (error) => (failed = error));
  const deadline = Date.now() + START_TIMEOUT_MS;
  for (;;) {
    if (failed) throw failed;
    if (gone) return 'exited';
    const now = await probe(port, dataDir).catch(() => ({ state: 'free' }) as Probe);
    if (now.state === 'ours') return 'ready';
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`mysqld did not start in ${START_TIMEOUT_MS / 1000} s`);
    }
    await sleep(250);
  }
}

async function createDatabase(rootUrl: string, name: string): Promise<void> {
  const connection = await mysql.createConnection({ uri: rootUrl });
  try {
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
    );
  } finally {
    await connection.end();
  }
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });
}

async function initialise(binary: string, dataDir: string): Promise<void> {
  if (existsSync(dataDir) && (await readdir(dataDir)).length > 0) {
    throw new Error(
      `${dataDir} is not empty and is not a MySQL data folder. Move it away, or delete it to start over.`,
    );
  }
  await mkdir(resolve(dataDir, '..'), { recursive: true });
  // mysqld creates the folder itself and refuses one that is not empty.
  if (existsSync(dataDir)) await rmdir(dataDir);
  await initializeDataDir({
    binary,
    dataDir,
    logFile: join(resolve(dataDir, '..'), 'mysql-initialize.log'),
  });
}

/**
 * Starts (or reuses) the persistent server and returns its URL
 * (`mysql://root@127.0.0.1:<port>/<databaseName>`). The database is created when missing.
 * `reused`: it was already running from this folder. Only the handle that started mysqld can
 * stop it; a reused handle leaves it running. Starts on the same data folder take turns.
 */
export async function startPersistentMysql(
  opts: PersistentMysqlOptions,
): Promise<{ url: string; reused: boolean; stop(): Promise<void> }> {
  const dataDir = resolve(opts.dataDir);
  await mkdir(resolve(dataDir, '..'), { recursive: true });
  // A ready-port probe alone misses mysqld while it is still opening InnoDB. Hold this through
  // readiness so a second launcher cannot open the same data files during that interval.
  return withMachineLock(`${dataDir}.startup.lock`, Number.POSITIVE_INFINITY, () =>
    startPersistentMysqlLocked({ ...opts, dataDir }),
  );
}

async function startPersistentMysqlLocked(
  opts: PersistentMysqlOptions,
): Promise<{ url: string; reused: boolean; stop(): Promise<void> }> {
  const dataDir = resolve(opts.dataDir);
  const rootUrl = `mysql://root@127.0.0.1:${opts.port}`;
  const url = `${rootUrl}/${opts.databaseName}`;

  const found = await probe(opts.port, dataDir);
  if (found.state === 'other') {
    throw new Error(
      `The port ${opts.port} is in use by another MySQL server or program (${found.why}). ` +
        'Pick another port; that server is left alone.',
    );
  }

  let exited: Promise<void> | undefined;
  if (found.state === 'free') {
    const binary = await ensureBinary(opts.version, opts.download);
    if (!existsSync(join(dataDir, 'mysql.ibd'))) await initialise(binary, dataDir);

    const args = [
      '--no-defaults',
      ...NO_MONITOR,
      `--datadir=${dataDir}`,
      `--port=${opts.port}`,
      '--bind-address=127.0.0.1',
      // Keeps off 33060 and the default socket / named pipe, which a real MySQL may use.
      '--mysqlx=OFF',
      ...(process.platform === 'win32' ? [] : [`--socket=${join(dataDir, 'mysqld.sock')}`]),
      `--pid-file=${join(dataDir, 'mysqld.pid')}`,
      `--log-error=${join(dataDir, 'error.log')}`,
      '--default-time-zone=+00:00',
      '--character-set-server=utf8mb4',
      '--collation-server=utf8mb4_0900_ai_ci',
      // The task search's FULLTEXT indexes (migration 0023) must never use InnoDB's English
      // stopword list: with the ngram parser it drops Portuguese pieces ("de", "pix").
      '--innodb-ft-enable-stopword=OFF',
      // Local data: committed work survives a mysqld restart, maybe not a power cut. Much faster
      // migrations on a slow disk.
      '--innodb-flush-log-at-trx-commit=2',
      '--sync-binlog=0',
      '--skip-log-bin',
    ];
    const child = spawn(binary, args, { detached: true, stdio: 'ignore', windowsHide: true });
    exited = new Promise((done) => child.once('exit', () => done()));
    child.unref();
    if ((await waitUntilReady(child, opts.port, dataDir)) === 'exited') {
      throw new Error(`mysqld exited while starting:\n${await errorLogTail(dataDir)}`);
    }
  }

  await createDatabase(rootUrl, opts.databaseName);

  return {
    url,
    reused: found.state === 'ours',
    async stop() {
      // A second app failing to bind its API port must not shut down the first app's database.
      if (found.state === 'ours') return;
      try {
        const c = await mysql.createConnection({ uri: rootUrl });
        try {
          await c.query('SHUTDOWN');
        } finally {
          c.destroy();
        }
      } catch (error) {
        if ((error as { code?: string }).code === 'ECONNREFUSED') return;
        throw error;
      }
      const deadline = Date.now() + STOP_TIMEOUT_MS;
      while (
        (await probe(opts.port, dataDir).catch(() => ({ state: 'free' }) as Probe)).state !== 'free'
      ) {
        if (Date.now() > deadline)
          throw new Error(`mysqld did not stop in ${STOP_TIMEOUT_MS / 1000} s`);
        await sleep(250);
      }
      // The port closes before the process is gone; wait for it so the folder is free.
      if (exited) await Promise.race([exited, sleep(STOP_TIMEOUT_MS)]);
      else {
        while (existsSync(join(dataDir, 'mysqld.pid')) && Date.now() < deadline) await sleep(250);
      }
    },
  };
}

export type ThrowawayMysqlOptions = {
  version: string;
  databaseName: string;
  /** SQL statements run before the server accepts connections. */
  initSql: string[];
  download: () => Promise<void>;
  /** Where its temporary folder goes: the system temporary folder by default. */
  tempParent?: string;
};

/**
 * Starts a server with new data in a temporary folder on a free port. `rootUrl` names no database.
 * `stop()` kills it and deletes the folder; so does the exit of this process.
 */
export async function startThrowawayMysql(
  opts: ThrowawayMysqlOptions,
): Promise<{ rootUrl: string; stop(): Promise<void> }> {
  const binary = await ensureBinary(opts.version, opts.download);
  const dir = await makeTempDir('test-mysql', { parent: opts.tempParent });
  const dataDir = join(dir, 'data');

  let child: ChildProcess | undefined;
  let exited = Promise.resolve();
  const removeExitHandler = onExit(() => {
    child?.kill('SIGKILL');
    try {
      removeTempDirSync(dir);
    } catch {
      // Left in the temporary folder; nothing more can be done while exiting.
    }
  });
  // The data is thrown away, so there is nothing to shut down cleanly.
  const stop = async () => {
    removeExitHandler();
    child?.kill('SIGKILL');
    await exited;
    await removeTempDir(dir);
  };

  try {
    await initialise(binary, dataDir);
    const initFile = join(dir, 'init.sql');
    await writeFile(initFile, opts.initSql.map((statement) => `${statement};\n`).join(''));

    for (let attempt = 1; ; attempt++) {
      const port = await freePort();
      const args = [
        '--no-defaults',
        ...NO_MONITOR,
        `--datadir=${dataDir}`,
        `--port=${port}`,
        '--bind-address=127.0.0.1',
        '--mysqlx=OFF',
        ...(process.platform === 'win32' ? [] : [`--socket=${join(dir, 'mysqld.sock')}`]),
        `--log-error=${join(dataDir, 'error.log')}`,
        `--init-file=${initFile}`,
        '--innodb-doublewrite=OFF',
      ];
      // Not detached: on Windows the server then dies with this process even if it is killed hard.
      const server = spawn(binary, args, { stdio: 'ignore', windowsHide: true });
      child = server;
      exited = new Promise((done) => server.once('close', () => done()));
      if ((await waitUntilReady(server, port, dataDir)) === 'ready') {
        const rootUrl = `mysql://root@127.0.0.1:${port}`;
        await createDatabase(rootUrl, opts.databaseName);
        return { rootUrl, stop };
      }
      if (attempt === PORT_ATTEMPTS) {
        throw new Error(`mysqld exited while starting:\n${await errorLogTail(dataDir)}`);
      }
    }
  } catch (error) {
    await stop();
    throw error;
  }
}
