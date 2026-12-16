// Shared by the API tests. Everything here creates data through commands, like the app does.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Db } from '@rr/db';
import { makeTempDir, removeTempDir } from '@rr/db/temp-dirs';
import { createTestDb } from '@rr/db/testing';
import { newId, type Actor, type Config } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppDeps } from '../app.js';
import { SESSION_COOKIE } from '../auth/sessions.js';
import { executeCommand, type CommandContext } from '../commands/bus.js';
import { createClient } from '../commands/clients.js';
import { createCompany, systemActor } from '../commands/companies.js';
import { GuardRegistry } from '../commands/guards.js';
import { createProject } from '../commands/projects.js';
import { createUser, userActor } from '../commands/users.js';
import { fakeEmbedder } from '../search/fake-embedder.js';

export const testConfig: Config = {
  databaseUrl: 'postgresql://unused-in-tests@127.0.0.1:1/unused',
  publicUrl: 'http://localhost:5173',
  port: 3000,
  companyTimezone: 'America/Sao_Paulo',
  nodeEnv: 'test',
  // Never written: `buildTestApp` and the e2e server give each app a temporary folder of its own.
  filesDir: join(tmpdir(), 'rr-test-files'),
  // Never written either: `buildTestApp` gives each app a temporary folder for the import.
  runrunitDir: join(tmpdir(), 'rr-test-runrunit'),
  // No lag log unless a test gives it a folder (buildTestApp).
  lagLogDir: null,
  // The test app answers questions itself unless a test starts the questions program.
  questionsUrl: null,
  // No restore program unless a test starts one.
  restoreUrl: null,
  // A key for tests only (encrypts the SMTP password a test saves); never a real one.
  secretsKey: '0123456789abcdef'.repeat(4),
  previousSecretsKeys: [],
  // Custom reports cannot run unless a test gives the reporting role's URL (buildTestApp).
  reportReaderDatabaseUrl: null,
  // The default of TRUST_PROXY. `app.inject` connects from 127.0.0.1, so a test can give the
  // client's address in X-Forwarded-For, or pass `remoteAddress` to connect from elsewhere.
  trustedProxies: ['loopback', 'uniquelocal'],
  // The fake SMTP servers of the tests listen on 127.0.0.1. A test that checks the public-only
  // rule builds its app with `smtpAllowPrivate: false`.
  smtpAllowPrivate: true,
  // Never written: the backup tests give each run a temporary folder and fake destinations.
  backupsDir: join(tmpdir(), 'rr-test-backups'),
  // The in-process fake SFTP and S3 servers listen on 127.0.0.1.
  backupsAllowLocal: true,
  backupsPgBinDir: null,
  appVersion: null,
  // Higher than the default 60: the tests' clock stands still, so every upload of a test file
  // falls in one hour. upload-limits.regression.test.ts sets its own limits.
  uploadsPerPersonPerHour: 1000,
  uploadsCompanyMaxBytes: 20480 * 1024 * 1024,
};

/**
 * The clock of a test app. It stands still at the moment the app was built, so times the app
 * writes can be compared exactly; `advance` moves it forward and `reset` puts it back.
 */
export type TestClock = { now(): Date; advance(ms: number): void; reset(): void };

export type TestApp = {
  app: FastifyInstance;
  db: Db;
  config: Config;
  clock: TestClock;
  /** The app's guard rules, empty at first: `guards.register('task.create', …)`. */
  guards: GuardRegistry;
  /** This app's RR_FILES_DIR: a new temporary folder, removed on `close`. */
  filesDir: string;
  /** Closes the app, removes its files folder and, when `buildTestApp` created the database, drops it. */
  close(): Promise<void>;
};

/**
 * The app on a fresh, migrated test database; use `app.inject(...)`. Pass `db` to put a second
 * app on a database that already exists (it is then not dropped on `close`). `live` goes to the
 * live relay (short intervals, another feed); with `logStream` the app logs there instead of
 * staying quiet. `secretsKey: null` runs the app as a server without RR_SECRETS_KEY.
 */
export async function buildTestApp(
  opts: {
    nodeEnv?: Config['nodeEnv'];
    /** PUBLIC_URL; default `testConfig.publicUrl` (plain http on localhost). */
    publicUrl?: string;
    db?: Db;
    secretsKey?: string | null;
    /** RR_LAG_LOG_DIR; default none. */
    lagLogDir?: string;
    /** RR_QUESTIONS_URL; default none. */
    questionsUrl?: string;
    /** RR_RESTORE_URL; default none. */
    restoreUrl?: string;
    /** The reporting role's URL, so custom reports can run (REPORT_READER_DATABASE_URL). */
    reportReaderDatabaseUrl?: string;
    /** RR_SMTP_ALLOW_PRIVATE; the tests' default is true (their fake SMTP servers are local). */
    smtpAllowPrivate?: boolean;
    uploadsPerPersonPerHour?: number;
    uploadsCompanyMaxBytes?: number;
    /** RR_BACKUPS_DIR; default a folder no test writes to (give a temporary one to write backups). */
    backupsDir?: string;
  } & Pick<
    AppDeps,
    'live' | 'logStream' | 'customReportTimeoutMilliseconds' | 'imports' | 'onDatabaseReplaced'
  > = {},
): Promise<TestApp> {
  const own = opts.db ? null : await createTestDb();
  const db = opts.db ?? own!.db;
  const filesDir = await makeTempDir('files');
  const runrunitDir = await makeTempDir('runrunit');
  const config: Config = {
    ...testConfig,
    nodeEnv: opts.nodeEnv ?? 'test',
    publicUrl: opts.publicUrl ?? testConfig.publicUrl,
    filesDir,
    runrunitDir,
    lagLogDir: opts.lagLogDir ?? null,
    questionsUrl: opts.questionsUrl ?? null,
    restoreUrl: opts.restoreUrl ?? null,
    ...(opts.secretsKey === undefined ? {} : { secretsKey: opts.secretsKey }),
    ...(opts.reportReaderDatabaseUrl === undefined
      ? {}
      : { reportReaderDatabaseUrl: opts.reportReaderDatabaseUrl }),
    ...(opts.smtpAllowPrivate === undefined ? {} : { smtpAllowPrivate: opts.smtpAllowPrivate }),
    ...(opts.backupsDir === undefined ? {} : { backupsDir: opts.backupsDir }),
    ...(opts.uploadsPerPersonPerHour === undefined
      ? {}
      : { uploadsPerPersonPerHour: opts.uploadsPerPersonPerHour }),
    ...(opts.uploadsCompanyMaxBytes === undefined
      ? {}
      : { uploadsCompanyMaxBytes: opts.uploadsCompanyMaxBytes }),
  };

  const start = Date.now();
  let offset = 0;
  const clock: TestClock = {
    now: () => new Date(start + offset),
    advance: (ms) => {
      offset += ms;
    },
    reset: () => {
      offset = 0;
    },
  };

  // Even as "production" a test app stays quiet.
  const guards = new GuardRegistry();
  const app = await buildApp({
    db,
    config,
    now: clock.now,
    guards,
    live: opts.live,
    ...(opts.onDatabaseReplaced ? { onDatabaseReplaced: opts.onDatabaseReplaced } : {}),
    logStream: opts.logStream,
    // Never the real model: on a test server with pgvector the app searches by meaning, and the
    // local E5 model would be downloaded and run for it. Real-model tests are opt-in files of
    // their own. A test that starts the questions program uses that program's embedder.
    ...(opts.questionsUrl ? {} : { embedder: fakeEmbedder() }),
    // Tests never reach the real Runrun.it: without a fake, every request fails to connect.
    imports: opts.imports ?? { runrunit: { fetch: noRealRunrunit } },
    ...(opts.customReportTimeoutMilliseconds === undefined
      ? {}
      : { customReportTimeoutMilliseconds: opts.customReportTimeoutMilliseconds }),
  });
  if (!opts.logStream) app.log.level = 'silent';

  return {
    app,
    db,
    config,
    clock,
    guards,
    filesDir,
    async close() {
      await app.close();
      await removeTempDir(filesDir);
      await removeTempDir(runrunitDir);
      await own?.drop();
    },
  };
}

/** The `fetch` of a test app's import unless the test gives the fake Runrun.it. */
async function noRealRunrunit(): Promise<Response> {
  throw new TypeError('fetch failed');
}

/** A user as the tests know it: with the password, to log in. */
export type TestUser = {
  id: string;
  companyId: string;
  username: string;
  email: string | null;
  name: string;
  role: 'admin' | 'manager' | 'member' | 'guest';
  password: string;
};

export const TEST_PASSWORD = 'senha-de-teste-123';

/** The actor a test user acts as, for calling commands directly. */
export function actorFor(user: Pick<TestUser, 'id' | 'companyId' | 'role'>): Actor {
  return userActor(user);
}

/** `{ actor, now }` for `executeCommand(db, as(user), command, input)`. */
export function as(
  user: Pick<TestUser, 'id' | 'companyId' | 'role'>,
  now = new Date(),
): CommandContext {
  return { actor: actorFor(user), now };
}

/**
 * Creates a user in `admin`'s company through `users.create`. The username (and the email made
 * from it) is unique on every call unless given; `email: null` makes one without an email.
 * Default: an active member with `TEST_PASSWORD`.
 */
export async function createTestUser(
  db: Db,
  admin: Pick<TestUser, 'id' | 'companyId' | 'role'>,
  overrides: Partial<Omit<TestUser, 'id' | 'companyId'>> & { isActive?: boolean } = {},
): Promise<TestUser> {
  return createUserAs(db, actorFor(admin), overrides);
}

async function createUserAs(
  db: Db,
  actor: Actor,
  overrides: Partial<Omit<TestUser, 'id' | 'companyId'>> & { isActive?: boolean },
): Promise<TestUser> {
  const role = overrides.role ?? 'member';
  const username = overrides.username ?? `${role}-${newId().toLowerCase()}`;
  const email = overrides.email === undefined ? `${username}@example.com` : overrides.email;
  const input = {
    username,
    ...(email === null ? {} : { email }),
    name: overrides.name ?? `Usuário ${role}`,
    role,
    password: overrides.password ?? TEST_PASSWORD,
    isActive: overrides.isActive ?? true,
  };
  const { result } = await executeCommand(db, { actor, now: new Date() }, createUser, input);
  return {
    id: result.id,
    companyId: result.companyId,
    username: result.username,
    email: result.email,
    name: result.name,
    role: result.role,
    password: input.password,
  };
}

/**
 * A new company with an admin and a member, all created through commands (`companies.create`
 * as the system, then `users.create`). Call it again for a second, unrelated company.
 */
export async function seedCompany(
  db: Db,
  opts: { name?: string; timezone?: string } = {},
): Promise<{
  company: { id: string; name: string; timezone: string };
  admin: TestUser;
  member: TestUser;
}> {
  const system = systemActor(newId());
  const { result: company } = await executeCommand(
    db,
    { actor: system, now: new Date() },
    createCompany,
    { name: opts.name ?? 'Empresa de Teste', timezone: opts.timezone ?? 'America/Sao_Paulo' },
  );
  const admin = await createUserAs(db, system, { role: 'admin', name: 'Ana Admin' });
  const member = await createTestUser(db, admin, { role: 'member', name: 'Márcio Membro' });
  return { company, admin, member };
}

/**
 * A client and a project in `admin`'s company, created through commands, for the tasks a test
 * makes: every task belongs to a project (docs/features.md "Projeto obrigatório"). Returns the
 * project's id.
 */
export async function createTestProject(
  db: Db,
  admin: TestUser,
  name = 'Projeto de Teste',
): Promise<string> {
  const context = { actor: actorFor(admin), now: new Date() };
  const { result: client } = await executeCommand(db, context, createClient, {
    name: `Cliente de ${name}`,
  });
  const { result: project } = await executeCommand(db, context, createProject, {
    clientId: client.id,
    name,
  });
  return project.id;
}

/**
 * Logs the user in through `POST /api/v1/auth/login` and returns the value for a `cookie`
 * header: `app.inject({ ..., headers: { cookie } })`.
 */
export async function loginAs(
  app: FastifyInstance,
  user: Pick<TestUser, 'username' | 'password'>,
): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: user.username, password: user.password },
  });
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE);
  if (res.statusCode !== 204 || !cookie) {
    throw new Error(`loginAs(${user.username}) failed: ${res.statusCode} ${res.body}`);
  }
  return `${SESSION_COOKIE}=${cookie.value}`;
}
