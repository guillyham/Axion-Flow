// Native PostgreSQL for dev/tests. Every owned child is hidden; foreign listeners are never stopped.
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { onExit } from 'signal-exit';
import { makeTempDir, removeTempDir, removeTempDirSync } from './temp-dirs.js';

export const LOCAL_POSTGRES_DEFAULT_PORT = 5437;
type Binaries = { initdb: string; postgres: string; pg_ctl: string };
/** Binaries in a folder named by RR_TEST_POSTGRES_BIN_DIR, for running the tests on another release. */
export function binariesInFolder(folder: string): Binaries {
  const extension = process.platform === 'win32' ? '.exe' : '';
  const found = {
    initdb: join(folder, `initdb${extension}`),
    postgres: join(folder, `postgres${extension}`),
    pg_ctl: join(folder, `pg_ctl${extension}`),
  };
  for (const path of Object.values(found))
    if (!existsSync(path)) throw new Error(`RR_TEST_POSTGRES_BIN_DIR has no ${path}`);
  return found;
}
async function binaries(): Promise<Binaries> {
  // Installations may run any PostgreSQL from 17 on (server-check.ts). The bundled release is 17;
  // RR_TEST_POSTGRES_BIN_DIR lets the same suite run on a newer one, such as 18.
  const chosenFolder = process.env.RR_TEST_POSTGRES_BIN_DIR;
  if (chosenFolder) return binariesInFolder(chosenFolder);
  // The package's lifecycle API spawns visible Windows helpers and uses taskkill. Only reuse its binaries.
  const require = createRequire(import.meta.url);
  const module = (await import(
    pathToFileURL(join(dirname(require.resolve('embedded-postgres')), 'binary.js')).href
  )) as { default: () => Promise<Binaries> };
  return module.default();
}
/** The major release of a postgres binary, read from `postgres --version` ("postgres (PostgreSQL) 18.7"). */
function majorVersionOf(postgresBinary: string): string {
  const result = spawnSync(postgresBinary, ['--version'], { windowsHide: true, encoding: 'utf8' });
  const major = /\(PostgreSQL\) (\d+)/.exec(result.stdout ?? '')?.[1];
  if (!major) throw new Error(`Cannot read the PostgreSQL version of ${postgresBinary}`);
  return major;
}
async function run(binary: string, args: string[]): Promise<void> {
  await new Promise<void>((done, fail) => {
    const child = spawn(binary, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [child.stdout, child.stderr])
      stream?.on('data', (part: Buffer) => {
        output = (output + part.toString()).slice(-6000);
      });
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`PostgreSQL helper timed out: ${output}`));
    }, 90000);
    child.once('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      code === 0 ? done() : fail(new Error(`PostgreSQL helper failed (${code}): ${output}`));
    });
  });
}
export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => done(port));
    });
  });
}
async function portOccupied(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const finish = (occupied: boolean) => {
      socket.destroy();
      done(occupied);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(1000, () => finish(true));
  });
}
async function connectWhenReady(
  url: string,
  child: ChildProcess,
  log: () => string,
): Promise<Client> {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`PostgreSQL exited: ${log()}`);
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 1000 });
    try {
      await client.connect();
      return client;
    } catch {
      await client.end();
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`PostgreSQL did not become ready: ${log()}`);
}
/**
 * Starts PostgreSQL on a data folder (a new temporary one by default). `settings` are extra
 * server settings for this start, such as `{ shared_preload_libraries: 'pg_stat_statements' }`
 * for the scale simulation; they are not written to the data folder.
 */
export async function startLocalPostgres(
  options: {
    dataDir?: string;
    port?: number;
    tempParent?: string;
    settings?: Record<string, string>;
  } = {},
): Promise<{ url: string; reused: boolean; stop(): Promise<void> }> {
  const temporary = options.dataDir === undefined;
  const dataDir = options.dataDir
    ? resolve(options.dataDir)
    : await makeTempDir('postgres', { parent: options.tempParent });
  const port = options.port ?? (temporary ? await freePort() : LOCAL_POSTGRES_DEFAULT_PORT);
  const passwordFile = join(dataDir, 'rr-local-password');
  const password = existsSync(passwordFile)
    ? (await readFile(passwordFile, 'utf8')).trim()
    : randomBytes(32).toString('hex');
  const rootUrl = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
  const url = `postgresql://postgres:${password}@127.0.0.1:${port}/rr`;
  const bin = await binaries().catch(async (error: unknown) => {
    if (temporary) await removeTempDir(dataDir);
    throw error;
  });
  if (await portOccupied(port)) {
    if (!temporary && existsSync(join(dataDir, 'postmaster.pid'))) {
      const lines = (await readFile(join(dataDir, 'postmaster.pid'), 'utf8')).split(/\r?\n/);
      if (
        existsSync(passwordFile) &&
        resolve(lines[1] ?? '') === dataDir &&
        Number(lines[3]) === port
      ) {
        const probe = new Client({ connectionString: rootUrl, connectionTimeoutMillis: 1500 });
        try {
          await probe.connect();
          const result = await probe.query('SHOW data_directory');
          if (resolve(String(result.rows[0]?.data_directory)) === dataDir)
            return { url, reused: true, stop: async () => {} };
        } catch {
          /* A foreign listener or stale pid file is never reused. */
        } finally {
          await probe.end();
        }
      }
    }
    if (temporary) await removeTempDir(dataDir);
    throw new Error(`Port ${port} is occupied by another server; it was left untouched`);
  }
  let child: ChildProcess | undefined;
  let removeExitHook = () => {};
  try {
    if (!existsSync(join(dataDir, 'PG_VERSION'))) {
      await mkdir(dataDir, { recursive: true });
      if ((await readdir(dataDir)).length)
        throw new Error('PostgreSQL data directory is not empty; it was left untouched');
      const initializationDir = await makeTempDir('postgres-init');
      const initializationPassword = join(initializationDir, 'password');
      await writeFile(initializationPassword, password, { mode: 0o600 });
      try {
        await run(bin.initdb, [
          '-D',
          dataDir,
          '-U',
          'postgres',
          '--auth-local=trust',
          '--auth-host=scram-sha-256',
          '--pwfile=' + initializationPassword,
          '--locale=C',
          '--encoding=UTF8',
          ...(temporary ? ['--no-sync'] : []),
        ]);
      } finally {
        await removeTempDir(initializationDir);
      }
      await writeFile(passwordFile, password, { mode: 0o600 });
    } else {
      // A data folder only opens with the major release that created it (17 data cannot run on 18).
      const folderMajor = (await readFile(join(dataDir, 'PG_VERSION'), 'utf8')).trim();
      const binariesMajor = majorVersionOf(bin.postgres);
      if (folderMajor !== binariesMajor)
        throw new Error(
          `PostgreSQL ${binariesMajor} cannot open a PostgreSQL ${folderMajor} data directory (${dataDir})`,
        );
    }
    const flags = [
      '-D',
      dataDir,
      '-h',
      '127.0.0.1',
      '-p',
      String(port),
      '-c',
      'timezone=UTC',
      '-c',
      'log_timezone=UTC',
      '-c',
      'max_connections=200',
      '-c',
      'shared_buffers=32MB',
      '-c',
      'unix_socket_directories=',
    ];
    if (temporary)
      flags.push('-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off');
    for (const [name, value] of Object.entries(options.settings ?? {}))
      flags.push('-c', `${name}=${value}`);
    child = spawn(bin.postgres, flags, {
      windowsHide: true,
      // A dev server must not get the terminal's Ctrl+C: dev.ts stops it cleanly, last. On Windows
      // its own hidden console does that, shared by all its processes; detached, it would have no
      // console at all and each of them would open a window.
      detached: !temporary && process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr])
      stream?.on('data', (part: Buffer) => {
        output = (output + part.toString()).slice(-6000);
      });
    let spawnError: Error | undefined;
    child.once('error', (error) => {
      spawnError = error;
    });
    removeExitHook = onExit(() => {
      spawnSync(bin.pg_ctl, ['-D', dataDir, '-m', 'immediate', '-w', '-t', '10', 'stop'], {
        windowsHide: true,
        timeout: 15000,
        stdio: 'ignore',
      });
      if (temporary) removeTempDirSync(dataDir);
    });
    const client = await connectWhenReady(rootUrl, child, () => spawnError?.message ?? output);
    try {
      if (!(await client.query("SELECT 1 FROM pg_database WHERE datname='rr'")).rowCount)
        await client.query('CREATE DATABASE rr TEMPLATE template0');
    } finally {
      await client.end();
    }
    let stopped = false;
    return {
      url,
      reused: false,
      async stop() {
        if (stopped) return;
        stopped = true;
        await run(bin.pg_ctl, ['-D', dataDir, '-m', 'fast', '-w', '-t', '25', 'stop']);
        removeExitHook();
        if (temporary) await removeTempDir(dataDir);
      },
    };
  } catch (error) {
    if (child?.pid)
      await run(bin.pg_ctl, ['-D', dataDir, '-m', 'immediate', '-w', '-t', '10', 'stop']).catch(
        () => child?.kill(),
      );
    removeExitHook();
    if (temporary) await removeTempDir(dataDir);
    throw error;
  }
}
