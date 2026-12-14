// The API for the e2e run: a throwaway PostgreSQL 17, a fresh migrated test
// database, the real app listening on a free port, the worker draining the outbox (it creates the
// notifications the bell shows), and a seeded board; beside it, a second installation with one
// company only, on a database and port of its own (`E2eSeed.singleCompany`). Started by global-setup.ts
// as a child process (run with tsx, like the API's own scripts). Never connects to any other
// PostgreSQL server.
//
// Prints one line `RR_E2E_READY <json>` when ready (see `E2eSeed`). Stops everything (app,
// database, PostgreSQL) when it reads `stop` on stdin, when stdin closes, or on SIGINT / SIGTERM.
//
// Everything it writes goes in RR_E2E_TEMP_DIR, the folder global-setup.ts makes and removes: the
// throwaway PostgreSQL's folder and the uploaded files, both removed again on stop. Started on its
// own, without that variable, it makes a temporary folder of its own and removes it on stop.
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { buildApp } from '@rr/api/src/app.js';
import { FileStore } from '@rr/api/src/files/store.js';
import { createSetupAccount } from '@rr/api/src/initial-admin.js';
import { fakeRunrunitFetch } from '@rr/api/src/importer/fake-runrunit.js';
import { seedCompany, testConfig, type TestUser } from '@rr/api/src/test/helpers.js';
import { setUpReportReader, taskTypes } from '@rr/db';
import { makeTempDir, removeTempDir } from '@rr/db/temp-dirs';
import { createTestDb, startLocalPostgres } from '@rr/db/testing';
import { runChainRuleUpdates } from '@rr/worker/src/chain-rule-updates.js';
import { runSearchIndex } from '@rr/worker/src/search-index.js';
import { createHandlers } from '@rr/worker/src/handlers.js';
import { runDispatcher, type DispatcherLogger } from '@rr/worker/src/outbox.js';
import { seedBackupCompany, switchBackupsOn, type BackupsSeed } from './backups.js';
import { seedBigBoard, type BigBoardSeed } from './big-board.js';
import { seedImportedSprint, type ImportedSprintSeed } from './imported-sprint.js';

type FastifyInstance = Awaited<ReturnType<typeof buildApp>>;

/** Only problems: one line per dispatched event would bury the run's output. */
const workerLogger: DispatcherLogger = {
  info: () => {},
  warn: (message, fields) => console.warn('e2e worker:', message, fields ?? ''),
  error: (message, fields) => console.error('e2e worker:', message, fields ?? ''),
};

/** Runs the worker's dispatcher until the returned function stops it. */
function startWorker(
  db: Parameters<typeof createHandlers>[0]['db'],
  filesDir: string,
): () => Promise<void> {
  const stop = new AbortController();
  const indexing = runSearchIndex({ db, signal: stop.signal, logger: workerLogger });
  const followingRules = runChainRuleUpdates({
    db,
    signal: stop.signal,
    logger: workerLogger,
    pollMs: 100,
  });
  const running = runDispatcher({
    db,
    // The same folder as the app's, so deleted files are removed.
    handlers: createHandlers({ logger: workerLogger, db, files: new FileStore(filesDir) }),
    signal: stop.signal,
    pollMs: 100,
    logger: workerLogger,
  });
  return async () => {
    stop.abort();
    await Promise.all([running, indexing, followingRules]);
  };
}

export type E2eSeed = {
  apiUrl: string;
  boardId: string;
  boardName: string;
  userA: { username: string; password: string; name: string };
  userB: { username: string; password: string; name: string };
  /** The board with 2,000 tasks and the one person on it (big-board.ts). */
  bigBoard: BigBoardSeed;
  /** A sprint as the Runrun.it import leaves it (imported-sprint.ts). */
  importedSprint: ImportedSprintSeed;
  /**
   * The administrator of a company of its own, empty, for Configurações › Importar
   * (runrunit-import.spec.ts): what the fake Runrun.it brings in stays out of userA's company.
   */
  importAdmin: { username: string; password: string; name: string };
  /**
   * A second installation with one company only, as a real install has, served at its own web
   * address (`webUrl`, global-setup.ts). The main one holds three companies (userA's, the import's
   * and the setup account's), and a server with more than one runs no custom report
   * (`several_companies`, docs/reports.md); custom-reports.spec.ts runs on this one.
   */
  singleCompany: SingleCompanySeed;
  /** A company of its own for Configurações › Backup (settings-backups.spec.ts, backups.ts). */
  backups: BackupsSeed;
  /**
   * The project specs put their tasks in when the project does not matter: every task belongs to
   * one (docs/features.md "Projeto obrigatório"). `postTask` (session.ts) uses it.
   */
  project: { id: string; name: string };
};

export type SingleCompanySeed = {
  apiUrl: string;
  webUrl: string;
  userA: { username: string; password: string; name: string };
  userB: { username: string; password: string; name: string };
};

const webOrigin = process.env.RR_E2E_WEB_ORIGIN ?? 'http://localhost:5174';
const singleCompanyWebOrigin =
  process.env.RR_E2E_SINGLE_COMPANY_WEB_ORIGIN ?? 'http://localhost:5175';

async function call(
  app: FastifyInstance,
  cookie: string,
  method: 'POST' | 'GET',
  url: string,
  payload?: unknown,
): Promise<{ id: string }> {
  const res = await app.inject({ method, url, headers: { cookie }, payload: payload as object });
  if (res.statusCode >= 300) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
  return res.json();
}

async function login(app: FastifyInstance, user: TestUser): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: user.username, password: user.password },
  });
  const cookie = res.cookies.find((c) => c.name === 'rr_session');
  if (res.statusCode !== 204 || !cookie) throw new Error(`login failed: ${res.statusCode}`);
  return `rr_session=${cookie.value}`;
}

/** The folder for everything this server writes, and how to clean it on stop. */
async function tempFolder(): Promise<{ path: string; cleanUp(): Promise<void> }> {
  const given = process.env.RR_E2E_TEMP_DIR;
  if (!given) {
    const own = await makeTempDir('e2e-api');
    return { path: own, cleanUp: () => removeTempDir(own) };
  }
  // global-setup.ts removes the folder itself once this process has exited.
  return { path: given, cleanUp: () => removeTempDir(join(given, 'files')) };
}

/**
 * Makes the read-only reporting role on the throwaway server and returns the URL that logs in as
 * it, so Relatórios › Personalizados can run SQL (custom-reports.spec.ts). The role goes with the
 * throwaway PostgreSQL on stop.
 */
async function reportReaderUrl(databaseUrl: string): Promise<string> {
  const user = `rr_reader_${randomBytes(4).toString('hex')}`;
  const password = `reader-${randomBytes(12).toString('hex')}`;
  await setUpReportReader({ databaseUrl, password, user });
  const url = new URL(databaseUrl);
  url.username = user;
  url.password = password;
  return url.toString();
}

/**
 * The single-company installation (`E2eSeed.singleCompany`): its own database on the same
 * throwaway PostgreSQL, an admin and a member, and the reporting role, so custom reports run. No
 * worker: nothing its spec does waits on the outbox. Adds what it starts to `cleanups`.
 */
async function startSingleCompanyServer(
  tempPath: string,
  cleanups: Array<() => Promise<unknown>>,
): Promise<SingleCompanySeed> {
  const testDb = await createTestDb();
  cleanups.push(() => testDb.drop());
  const filesDir = join(tempPath, 'single-company-files');
  await mkdir(filesDir);
  cleanups.push(() => removeTempDir(filesDir));

  const app = await buildApp({
    db: testDb.db,
    config: {
      ...testConfig,
      publicUrl: singleCompanyWebOrigin,
      filesDir,
      reportReaderDatabaseUrl: await reportReaderUrl(testDb.url),
      runrunitDir: join(tempPath, 'single-company-runrunit'),
    },
    live: { pollMs: 100 },
  });
  cleanups.push(() => app.close());
  const { admin, member } = await seedCompany(testDb.db);
  await switchBackupsOn(testDb.db, admin);

  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return {
    apiUrl: `http://127.0.0.1:${address.port}`,
    webUrl: singleCompanyWebOrigin,
    userA: { username: admin.username, password: admin.password, name: admin.name },
    userB: { username: member.username, password: member.password, name: member.name },
  };
}

async function main(): Promise<void> {
  const temp = await tempFolder();
  // Cleanups run last first, so the folder goes once nothing uses it any more.
  const cleanups: Array<() => Promise<unknown>> = [() => temp.cleanUp()];
  let stopping = false;
  const stop = async (code: number) => {
    if (stopping) return;
    stopping = true;
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup();
      } catch (error) {
        console.error('e2e api-server cleanup failed:', error);
      }
    }
    process.exit(code);
  };
  process.on('SIGINT', () => void stop(0));
  process.on('SIGTERM', () => void stop(0));
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    if (chunk.includes('stop')) void stop(0);
  });
  process.stdin.on('end', () => void stop(0));

  try {
    const postgres = await startLocalPostgres({ tempParent: temp.path });
    cleanups.push(() => postgres.stop());
    const filesDir = join(temp.path, 'files');
    await mkdir(filesDir);
    // Configurações › Backup's "Este servidor": Baixar reads the seeded backup from here.
    const backupsDir = join(temp.path, 'backups');
    await mkdir(backupsDir);
    cleanups.push(() => removeTempDir(backupsDir));

    // createTestDb() reads the server's root URL from here.
    const root = new URL(postgres.url);
    root.pathname = '';
    process.env.RR_TEST_POSTGRES_URL = root.toString().replace(/\/$/, '');
    const testDb = await createTestDb();
    cleanups.push(() => testDb.drop());

    const app = await buildApp({
      db: testDb.db,
      config: {
        ...testConfig,
        publicUrl: webOrigin,
        filesDir,
        backupsDir,
        reportReaderDatabaseUrl: await reportReaderUrl(testDb.url),
        runrunitDir: join(temp.path, 'runrunit'),
      },
      live: { pollMs: 100 },
      // Configurações › Importar reads the fake Runrun.it, never the real one. A quarter second
      // between requests, so a run lasts long enough to watch and to stop.
      imports: { runrunit: { fetch: fakeRunrunitFetch(), pauseMs: 250 } },
    });
    cleanups.push(() => app.close());
    cleanups.push(startWorker(testDb.db, filesDir));

    const { company, admin, member } = await seedCompany(testDb.db);
    await switchBackupsOn(testDb.db, admin);
    // Task types go in directly, as the Runrun.it import leaves them (Configurações › Tipos makes
    // them by hand, which config-panel.spec.ts covers). Revisão and Teste can be follow-ups in a
    // chain; Desenvolvimento cannot. The last three are as imported (no short name), for the
    // chain rules of chain-rules.spec.ts. Analisar requisitos has the colour and standard time
    // the import brings, which the Tipo picker shows (new-task-pickers.spec.ts).
    await testDb.db.insert(taskTypes).values([
      { companyId: company.id, name: 'Desenvolvimento', shortName: 'DEV', isChainable: false },
      { companyId: company.id, name: 'Revisão', shortName: 'REVISÃO', isChainable: true },
      { companyId: company.id, name: 'Teste', shortName: 'TESTE', isChainable: true },
      { companyId: company.id, name: 'Implementação Web', shortName: null, isChainable: false },
      { companyId: company.id, name: 'Revisar o código', shortName: null, isChainable: false },
      { companyId: company.id, name: 'Testar funcionalidade', shortName: null, isChainable: false },
      {
        companyId: company.id,
        name: 'Analisar requisitos',
        shortName: null,
        isChainable: false,
        color: '#22c55e',
        standardEffortMinutes: 120,
      },
    ]);
    const adminCookie = await login(app, admin);
    const boardName = 'Sprint 161';
    const board = await call(app, adminCookie, 'POST', '/api/v1/boards', { name: boardName });
    for (const [name, timeBehaviour] of [
      ['Trabalhando', 'counting'],
      ['Pausada', 'paused'],
      ['Entregue', 'done'],
    ] as const) {
      await call(app, adminCookie, 'POST', `/api/v1/boards/${board.id}/stages`, {
        name,
        timeBehaviour,
      });
    }
    await call(app, adminCookie, 'POST', `/api/v1/boards/${board.id}/members`, {
      userId: member.id,
    });
    // One card with every field the board shows, so the screenshots show the whole card.
    const client = await call(app, adminCookie, 'POST', '/api/v1/clients', {
      name: 'Produto Exemplo',
    });
    const projectName = 'V7.1 build 2';
    const project = await call(app, adminCookie, 'POST', '/api/v1/projects', {
      clientId: client.id,
      name: projectName,
    });
    await call(app, adminCookie, 'POST', '/api/v1/tasks', {
      boardId: board.id,
      title: 'Análise sobre relatórios enviados pelo suporte',
      projectId: project.id,
      desiredDueAt: '2026-12-01T15:00:00.000Z',
      isUrgent: true,
    });

    const bigBoard = await seedBigBoard(testDb.db, admin, (method, url, payload) =>
      call(app, adminCookie, method, url, payload),
    );

    const importCompany = await seedCompany(testDb.db, { name: 'Empresa da Importação' });
    await switchBackupsOn(testDb.db, importCompany.admin);
    const backupCompany = await seedCompany(testDb.db, { name: 'Empresa dos Backups' });
    const restoredCompany = await seedCompany(testDb.db, { name: 'Empresa Restaurada' });
    const backups = await seedBackupCompany(testDb.db, backupsDir, backupCompany, restoredCompany);
    const importedSprint = await seedImportedSprint(testDb.db, admin, (method, url, payload) =>
      call(app, adminCookie, method, url, payload),
    );

    // install.sh's `admin` / `admin`, in a company of its own so its "!" shows in no other spec
    // (setup-account.spec.ts deletes it).
    await createSetupAccount(testDb.db, {
      company: 'Empresa da instalação',
      timezone: 'America/Sao_Paulo',
    });

    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');

    const seed: E2eSeed = {
      apiUrl: `http://127.0.0.1:${address.port}`,
      boardId: board.id,
      boardName,
      userA: { username: admin.username, password: admin.password, name: admin.name },
      userB: { username: member.username, password: member.password, name: member.name },
      bigBoard,
      importedSprint,
      project: { id: project.id, name: projectName },
      importAdmin: {
        username: importCompany.admin.username,
        password: importCompany.admin.password,
        name: importCompany.admin.name,
      },
      backups,
      singleCompany: await startSingleCompanyServer(temp.path, cleanups),
    };
    console.log(`RR_E2E_READY ${JSON.stringify(seed)}`);
  } catch (error) {
    console.error('e2e api-server failed:', error);
    await stop(1);
  }
}

void main();
