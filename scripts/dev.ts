// `pnpm dev`: the whole app on this machine, no Docker.
//
// Reads `.env` when there is one. Without DATABASE_URL it starts a local PostgreSQL 17 whose data
// stays in `.data/postgres` (git-ignored) on 127.0.0.1:5437 (RR_DEV_POSTGRES_PORT), never the
// machine's own PostgreSQL. Without RR_SECRETS_KEY it uses one kept in `.data/secrets-key`
// (development only: the SMTP password saved in Configurações › E-mail stays readable). Uploaded files go to `.data/files` unless RR_FILES_DIR is set. Then
// it runs the migrations and starts the API (127.0.0.1:3000), the worker and the Vite dev server
// (http://localhost:5173, `/api` proxied to the API).
// With RR_BACKUPS_PG_BIN_DIR set (a folder with PostgreSQL's pg_dump, pg_restore and psql), the
// restore program starts too (127.0.0.1:3002, RR_DEV_RESTORE_PORT), so Configurações › Backup ›
// Restaurar backup works here as on a server.
// Ctrl+C stops the apps, and the local PostgreSQL last only when this run started it.
//
// `pnpm dev:seed-admin --company "Nome" --username ana --name "Ana"` creates the first
// admin in that same database (with `pnpm dev` running or not); it takes seed:admin's options.
// `pnpm dev:test-logins` gives the people imported from Runrun.it one password (asked for), so
// they can log in for tests.
// `pnpm import:task-types` imports the task types from Runrun.it into that database the same way
// (RUNRUNIT_APP_KEY / RUNRUNIT_USER_TOKEN from `.env`), and `pnpm import:runrunit` everything
// (`-- --only=tasks` for one entity, `-- --refresh` to ask Runrun.it again), keeping Runrun.it's
// answers and the import's progress in `.data/runrunit` (RR_RUNRUNIT_DIR).
// `pnpm db:check` runs the read-only integrity report (packages/db/src/integrity-check.ts) on
// that database and its files folder; it does not migrate, so it changes nothing.
// `pnpm db:clean-text` cleans the free text already stored there the way new text is cleaned
// (apps/api/src/maintenance/clean-stored-text.ts), writing the usual events; safe to run again.
// `pnpm db:fill-rule-descriptions` fills the descriptions board rules left out before 2026-12-10
// (apps/api/src/maintenance/fill-rule-created-descriptions.ts); a dry run unless `--apply`.
// `pnpm db:link-imported-chains --board <name or id>` connects the imported reviews in a board's
// Backlog to their main task's chain (apps/api/src/maintenance/link-imported-chains.ts); a dry run
// unless `--apply`.
// `pnpm db:merge-people --duplicate <username or id> --into <username or id>` merges a duplicate
// person into the one who stays (apps/api/src/maintenance/merge-people.ts); a dry run unless
// `--apply`.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createDb, runMigrations } from '@rr/db';
import { startLocalPostgres, tryMachineLock } from '@rr/db/testing';
import { START_ME_AGAIN } from '../apps/api/src/restore/closed-app.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const dataDir = `${root}/.data`;
const log = (message: string) => console.log(`[dev] ${message}`);

type LocalPostgres = { url: string; reused: boolean; stop(): Promise<void> } | null;

/** The environment every process gets, and the local PostgreSQL when this started one. */
async function prepareEnv(
  checkApiPort = false,
): Promise<{ env: NodeJS.ProcessEnv; postgres: LocalPostgres }> {
  if (existsSync(`${root}/.env`)) {
    process.loadEnvFile(`${root}/.env`);
    log('read .env');
  }
  const env: NodeJS.ProcessEnv = { ...process.env };
  await mkdir(dataDir, { recursive: true });

  if (!env.RR_SECRETS_KEY) {
    const file = `${dataDir}/secrets-key`;
    if (!existsSync(file)) await writeFile(file, randomBytes(32).toString('hex'), { mode: 0o600 });
    env.RR_SECRETS_KEY = (await readFile(file, 'utf8')).trim();
  }
  env.PUBLIC_URL ||= 'http://localhost:5173';
  env.PORT ||= '3000';
  env.HOST ||= '127.0.0.1';
  env.NODE_ENV ||= 'development';
  // The API runs in apps/api; without this its default would be apps/api/.data/files.
  env.RR_FILES_DIR ||= `${dataDir}/files`;
  // The same folder `pnpm import:runrunit` uses, so Configurações › Importar continues its runs.
  env.RR_RUNRUNIT_DIR ||= `${dataDir}/runrunit`;
  env.RR_MODELS_DIR ||= `${dataDir}/models`;
  // One folder for the worker, the restore program and the api, which run in different ones.
  env.RR_BACKUPS_DIR ||= `${dataDir}/backups`;
  if (checkApiPort) await assertApiPortAvailable(Number(env.PORT), env.HOST);

  let postgres: LocalPostgres = null;
  if (!env.DATABASE_URL) {
    const port = Number(env.RR_DEV_POSTGRES_PORT || 5437);
    log(
      `starting the local PostgreSQL (data in .data/postgres, port ${port}; the first run takes a while)`,
    );
    postgres = await startLocalPostgres({ dataDir: `${dataDir}/postgres`, port });
    if (postgres.reused)
      log('the local PostgreSQL was already running (pnpm dev, or an earlier run); using it');
    env.DATABASE_URL = postgres.url;
  } else {
    log('using DATABASE_URL from the environment');
  }
  return { env, postgres };
}

/** Refuse an existing API before touching PostgreSQL, including older launchers without a lock file. */
async function assertApiPortAvailable(port: number, host: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const server = createServer();
    server.once('error', (error: NodeJS.ErrnoException) =>
      reject(
        error.code === 'EADDRINUSE'
          ? new Error(
              `API port ${port} is already in use. Another pnpm dev may already be running; stop that app before starting another. Its database was left alone.`,
            )
          : error,
      ),
    );
    server.listen(port, host, () => server.close((error) => (error ? reject(error) : resolve())));
  });
}

/** Each output line of the child, prefixed with its name. */
function prefixed(name: string, child: ChildProcess): void {
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    createInterface({ input: stream }).on('line', (line) => console.log(`[${name}] ${line}`));
  }
}

function startApp(name: string, app: string, script: string, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, ['--import', 'tsx', script], {
    cwd: `${root}/apps/${app}`,
    windowsHide: true,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  prefixed(name, child);
  return child;
}

/**
 * Waits until the API answers /health. It converts old permission profiles as it starts, and the
 * worker's automations ask those profiles what they may do, so the worker starts after it.
 */
async function waitHealthy(apiUrl: string, api: ChildProcess): Promise<void> {
  while (!exited(api)) {
    const answer = await fetch(`${apiUrl}/api/v1/health`).catch(() => null);
    if (answer?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

const exited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

function waitExit(child: ChildProcess, ms: number): Promise<boolean> {
  if (exited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function dev(): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  const release = await tryMachineLock(`${dataDir}/dev.lock`);
  if (!release)
    throw new Error(
      'pnpm dev is already running for this checkout. Use the existing app, or stop it before starting another.',
    );
  try {
    await runDev();
    // Keep ownership until shutdown, rather than only until the servers finish starting.
    await new Promise<void>(() => {});
  } finally {
    release();
  }
}

async function runDev(): Promise<void> {
  const { env, postgres } = await prepareEnv(true);
  const children: ChildProcess[] = [];
  let vite: { close(): Promise<void> } | undefined;
  let stopping: Promise<void> | undefined;

  const stopAll = (code: number) =>
    (stopping ??= (async () => {
      log('stopping…');
      await vite?.close().catch(() => {});
      // In a terminal, Ctrl+C reaches the API and the worker too and they stop on their own.
      // Otherwise (or if they hang) they are ended here.
      for (const child of children) {
        if (!(await waitExit(child, 1_000))) child.kill('SIGINT');
      }
      for (const child of children) {
        if (!(await waitExit(child, 20_000))) child.kill('SIGKILL');
      }
      if (postgres && !postgres.reused) {
        log('stopping the local PostgreSQL');
        try {
          await postgres.stop();
        } catch (error) {
          console.error('[dev] could not stop the local PostgreSQL:', error);
          code = 1;
        }
      } else if (postgres) {
        log('leaving the reused local PostgreSQL running');
      }
      log('stopped');
      process.exit(code);
    })());

  process.on('SIGINT', () => {
    if (stopping) log('still stopping; the local PostgreSQL must shut down cleanly');
    void stopAll(0);
  });
  process.on('SIGTERM', () => void stopAll(0));
  // A Windows console closing.
  process.on('SIGHUP', () => void stopAll(0));

  try {
    log('running migrations');
    const db = createDb(env.DATABASE_URL!);
    try {
      await runMigrations(db);
    } finally {
      await db.$client.end();
    }

    const apiUrl = `http://${env.HOST === '0.0.0.0' ? '127.0.0.1' : env.HOST}:${env.PORT}`;
    const start = (
      name: string,
      app: string,
      script: string,
      appEnv: NodeJS.ProcessEnv = env,
    ): ChildProcess => {
      const child = startApp(name, app, script, appEnv);
      children.push(child);
      child.once('exit', (code) => {
        // As Docker does on a server: a restored database wants processes that start anew.
        if (!stopping && code === START_ME_AGAIN) {
          log(`starting ${name} again after a restored backup`);
          children.splice(children.indexOf(child), 1);
          start(name, app, script, appEnv);
        } else if (!stopping) {
          console.error(`[dev] ${name} exited (${code}); stopping everything`);
          void stopAll(1);
        }
      });
      return child;
    };
    if (env.RR_BACKUPS_PG_BIN_DIR) {
      const port = env.RR_DEV_RESTORE_PORT || '3002';
      env.RR_RESTORE_URL = `http://127.0.0.1:${port}`;
      const restoreEnv = { ...env, PORT: port, HOST: '127.0.0.1' };
      start('restore', 'worker', 'src/restore-server.ts', restoreEnv);
    }
    const api = start('api', 'api', 'src/server.ts');
    // Not waited for here: the pages can open meanwhile.
    void waitHealthy(apiUrl, api).then(() => {
      if (!stopping && !exited(api)) start('worker', 'worker', 'src/main.ts');
    });

    // Vite in this process; its config proxies `/api` to RR_API_URL.
    process.env.RR_API_URL = apiUrl;
    const { createServer } = await import('vite');
    const server = await createServer({
      root: `${root}/apps/web`,
      configFile: `${root}/apps/web/vite.config.ts`,
    });
    vite = server;
    await server.listen();
    server.printUrls();
    log(`API on ${apiUrl}. Open ${env.PUBLIC_URL} and log in.`);
    log(
      'No admin yet? In another terminal: pnpm dev:seed-admin --company "Nome" --username gt --name "Nome" (--email optional)',
    );
    log('Ctrl+C stops everything.');
  } catch (error) {
    console.error(`[dev] ${error instanceof Error ? error.message : String(error)}`);
    await stopAll(1);
  }
}

/**
 * API scripts that `pnpm dev:seed-admin`, `pnpm dev:test-logins` and the `pnpm import:*`
 * commands run on the dev database.
 */
const apiScripts: Record<string, string> = {
  'seed-admin': 'src/seed-admin.ts',
  'test-logins': 'src/dev-test-logins.ts',
  'import-task-types': 'src/importer/import-task-types.ts',
  'import-runrunit': 'src/importer/import-runrunit.ts',
  'db-check': '../../packages/db/src/integrity-check.ts',
  'clean-text': 'src/maintenance/clean-stored-text-cli.ts',
  'fill-rule-descriptions': 'src/maintenance/fill-rule-descriptions-cli.ts',
  'link-imported-chains': 'src/maintenance/link-imported-chains-cli.ts',
  'merge-people': 'src/maintenance/merge-people-cli.ts',
  'search-reindex': 'src/search/reindex-cli.ts',
};

/** Checks/projection maintenance use an existing schema and do not need the migrator's DDL grants. */
const scriptsWithoutMigrations = new Set(['db-check', 'search-reindex']);

/** Runs one of `apiScripts` against the database `pnpm dev` uses, migrated first unless it only reads. */
async function runApiScript(command: string, args: string[]): Promise<void> {
  const script = apiScripts[command]!;
  const { env, postgres } = await prepareEnv();
  // The API script runs in apps/api; without this the Runrun.it cache would land there.
  env.RR_RUNRUNIT_DIR ||= `${dataDir}/runrunit`;
  let code = 1;
  try {
    if (!scriptsWithoutMigrations.has(command)) {
      const db = createDb(env.DATABASE_URL!);
      try {
        await runMigrations(db);
      } finally {
        await db.$client.end();
      }
    }
    const child = spawn(process.execPath, ['--import', 'tsx', script, ...args], {
      cwd: `${root}/apps/api`,
      windowsHide: true,
      env,
      stdio: 'inherit',
    });
    code = await new Promise<number>((resolve) => child.once('exit', (c) => resolve(c ?? 1)));
  } finally {
    // Leave a server that `pnpm dev` is using alone.
    if (postgres && !postgres.reused) await postgres.stop();
  }
  process.exit(code);
}

const [command, ...rest] = process.argv.slice(2);
(command && apiScripts[command] ? runApiScript(command, rest) : dev()).catch((error: unknown) => {
  console.error(`[dev] failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
