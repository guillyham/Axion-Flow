// Configurações › Importar over HTTP (owner request 2026-12-07): an administrator imports from
// Runrun.it in the app. `GET /company/imports` (the company's current or last run),
// `GET /company/imports/runrunit` (what is imported already), `POST /company/imports/runrunit`
// (Importar) and `POST /company/imports/stop` (Parar). The import runs in the API process, one
// at a time, against the fake Runrun.it (importer/fake-runrunit.ts); the real API is never reached.
import { errorGroups, errorOccurrences, events, externalRefs, users, type Db } from '@rr/db';
import { runrunitStages } from '@rr/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { readdir } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import {
  FAKE_APP_KEY,
  FAKE_USER_TOKEN,
  fakeRunrunitFetch,
  type FakeOptions,
} from '../importer/fake-runrunit.js';
import {
  buildTestApp,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

type Reply = { status: number; body: any; raw: string };

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let adminCookie: string;
let memberCookie: string;
/** What the fake Runrun.it answers; a test changes it before it starts a run. */
let fake: FakeOptions;
/** Every path the fake Runrun.it was asked. */
let requests: string[];
/** While set, the fake answers nothing but the credentials check until it resolves. */
let gate: Promise<void> | null;
let logLines: string[];

const RIGHT = { appKey: FAKE_APP_KEY, userToken: FAKE_USER_TOKEN };

/** The fake Runrun.it, held at `gate` once past the credentials check. */
const gatedFetch: typeof globalThis.fetch = async (input, init) => {
  const isCheck = String(input).includes('limit=1&page=1');
  if (gate && !isCheck) await gate;
  return fakeRunrunitFetch(fake, requests)(input, init);
};

/** Holds the fake Runrun.it's answers until the returned function is called. */
function holdAnswers(): () => void {
  let release!: () => void;
  gate = new Promise((resolve) => (release = resolve));
  return () => {
    gate = null;
    release();
  };
}

beforeEach(async () => {
  fake = {};
  requests = [];
  gate = null;
  logLines = [];
  t = await buildTestApp({
    // As in production, so the request log is written: the tests read it.
    nodeEnv: 'production',
    logStream: { write: (line) => void logLines.push(line) },
    imports: { runrunit: { fetch: gatedFetch, pauseMs: 0 } },
  });
  ({ app, db } = t);
  const seeded = await seedCompany(db);
  admin = seeded.admin;
  adminCookie = await loginAs(app, admin);
  memberCookie = await loginAs(app, seeded.member);
});

afterEach(async () => {
  await t.close();
});

async function call(
  cookie: string,
  method: 'GET' | 'POST',
  path: string,
  payload?: unknown,
  headers: Record<string, string> = {},
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie, ...headers },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json(), raw: res.body };
}

function startBody(overrides: Record<string, unknown> = {}) {
  return {
    ...RIGHT,
    stages: ['users', 'teams'],
    boards: null,
    refresh: false,
    initialPassword: null,
    ...overrides,
  };
}

const start = (overrides: Record<string, unknown> = {}, cookie = adminCookie) =>
  call(cookie, 'POST', '/company/imports/runrunit', startBody(overrides));

/** The company's run once it has ended, asking every few milliseconds. */
async function ended(cookie = adminCookie): Promise<any> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const { body } = await call(cookie, 'GET', '/company/imports');
    if (body.run && !['running', 'stopping'].includes(body.run.status)) return body.run;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('The import did not end');
}

const importedCount = async (companyId: string, entityType: string) =>
  (
    await db
      .select()
      .from(externalRefs)
      .where(and(eq(externalRefs.companyId, companyId), eq(externalRefs.entityType, entityType)))
  ).length;

describe('who may import', () => {
  it('answers 404 to anyone but an administrator, before reading what they sent', async () => {
    expect((await call(memberCookie, 'GET', '/company/imports')).status).toBe(404);
    expect((await call(memberCookie, 'GET', '/company/imports/runrunit')).status).toBe(404);
    expect((await start({}, memberCookie)).status).toBe(404);
    expect((await call(memberCookie, 'POST', '/company/imports/runrunit', [])).status).toBe(404);
    expect((await call(memberCookie, 'POST', '/company/imports/stop')).status).toBe(404);
    expect(requests).toEqual([]);
  });

  it('refuses an API token, even an administrator’s: only a browser session imports', async () => {
    const token = await call(adminCookie, 'POST', '/api-tokens', {
      kind: 'personal',
      name: 'Importação',
    });
    const bearer = { authorization: `Bearer ${token.body.token}` };

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/company/imports/runrunit',
      headers: bearer,
      payload: startBody(),
    });

    expect([res.statusCode, res.json().error.code]).toEqual([403, 'session_required']);
    expect(requests).toEqual([]);
  });
});

describe('Importar', () => {
  it('checks the credentials first and says plainly when Runrun.it refuses them', async () => {
    const res = await start({ appKey: 'chave-errada' });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'import_source_refused',
      details: { reason: 'wrong_credentials' },
    });
    expect(requests).toEqual(['/users?limit=1&page=1']);
    expect((await call(adminCookie, 'GET', '/company/imports')).body).toEqual({ run: null });
  });

  it('runs in the background and ends with a summary of every stage', async () => {
    const res = await start({ stages: ['users', 'teams', 'clients', 'projects'] });

    expect(res.status).toBe(202);
    expect(res.body.run).toMatchObject({
      source: 'runrunit',
      status: 'running',
      stages: ['users', 'teams', 'clients', 'projects'],
      startedBy: { id: admin.id, name: admin.name },
    });
    const run = await ended();
    expect(run.status).toBe('finished');
    expect(run.problem).toBeNull();
    expect(run.finishedAt).not.toBeNull();
    expect(run.results.map((stage: any) => [stage.stage, stage.isDone])).toEqual([
      ['users', true],
      ['teams', true],
      ['clients', true],
      ['projects', true],
    ]);
    expect(run.results[0].created).toBeGreaterThan(0);
    expect(run.requests.fetched).toBeGreaterThan(1);
    expect(await importedCount(admin.companyId, 'project')).toBeGreaterThan(0);
    // Through the commands, as the command line imports: every row has its event.
    const importerEvents = await db
      .select()
      .from(events)
      .where(and(eq(events.companyId, admin.companyId), eq(events.actorType, 'importer')));
    expect(importerEvents.length).toBeGreaterThan(0);
  });

  it('imports only the stages switched on', async () => {
    await start({ stages: ['users', 'teams'] });
    const run = await ended();

    expect(run.results.map((stage: any) => stage.stage)).toEqual(['users', 'teams']);
    const resources = new Set(requests.map((path) => path.split('?')[0]));
    expect(resources).toEqual(new Set(['/users', '/teams']));
    expect(await importedCount(admin.companyId, 'client')).toBe(0);
  });

  it('brings the files in, to the app’s own files folder, and says how many', async () => {
    fake = {
      descriptions: {
        64068: { id: 64068, description: '<p><img src="/api/documents/9500/download"></p>' },
      },
      descriptionDocuments: [
        { id: 9500, file_name: 'image.png', file_size: 30, uploader_id: 'bruno-lima' },
      ],
    };
    await start({ stages: [...runrunitStages] });
    const run = await ended();

    expect(run.problem).toBeNull();
    const created = new Map(run.results.map((stage: any) => [stage.stage, stage.created]));
    expect(created.get('attachments')).toBe(2);
    expect(created.get('description-images')).toBe(1);
    expect(await readdir(t.filesDir)).toHaveLength(3);
    const state = await call(adminCookie, 'GET', '/company/imports/runrunit');
    expect(state.body.imported).toMatchObject({ attachments: 3, 'description-images': null });
  });

  it('lists the files left out in the import’s private folder', async () => {
    fake = {
      documents: {
        64068: [{ id: 2, file_name: 'app.apk', file_size: 20, uploader_id: 'bruno-lima' }],
      },
    };
    await start({ stages: [...runrunitStages] });
    await ended();

    const reports = (await readdir(t.config.runrunitDir)).filter((name) => name.endsWith('.csv'));
    expect(reports).toHaveLength(1);
  });

  it('stops with no_room when the files would not fit, and says nothing is lost', async () => {
    t.config.uploadsCompanyMaxBytes = 100;
    await start({ stages: [...runrunitStages] });
    const run = await ended();

    expect(run.status).toBe('failed');
    expect(run.problem).toMatchObject({ code: 'no_room' });
    expect(await importedCount(admin.companyId, 'comment')).toBeGreaterThan(0);
    expect(await readdir(t.filesDir)).toEqual([]);
  });

  it('imports only the boards named, as --boards does', async () => {
    await start({ stages: ['task-types', 'boards'], boards: ['999999'] });
    const run = await ended();

    expect(run.status).toBe('failed');
    expect(run.problem).toEqual({ code: 'boards_not_found', detail: '999999' });
    expect(await importedCount(admin.companyId, 'board')).toBe(0);
  });

  it('refuses a stage whose prerequisite is neither switched on nor imported before', async () => {
    const res = await start({ stages: ['teams', 'comments'] });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'import_prerequisites_missing',
      details: {
        missing: [
          { stage: 'users', neededBy: ['teams', 'comments'] },
          { stage: 'tasks', neededBy: ['comments'] },
        ],
      },
    });
    expect(requests).toEqual([]);

    // Once people are imported, a later run may import the teams alone.
    await start({ stages: ['users'] });
    await ended();
    const state = await call(adminCookie, 'GET', '/company/imports/runrunit');
    expect(state.body.imported.users).toBeGreaterThan(0);
    expect((await start({ stages: ['teams'] })).status).toBe(202);
    expect((await ended()).status).toBe('finished');
  });

  it('refuses a second run while one is going, from any company', async () => {
    const release = holdAnswers();
    expect((await start()).status).toBe(202);

    const again = await start();
    const other = await seedCompany(db, { name: 'Outra Empresa' });
    const fromOther = await start({}, await loginAs(app, other.admin));

    expect([again.status, again.body.error.code]).toEqual([409, 'import_running']);
    expect([fromOther.status, fromOther.body.error.code]).toEqual([409, 'import_running']);
    release();
    expect((await ended()).status).toBe('finished');
    // The other company sees no run of its own.
    const otherCookie = await loginAs(app, other.admin);
    expect((await call(otherCookie, 'GET', '/company/imports')).body).toEqual({ run: null });
  });

  it('stops at a 429 with rate_limited, and the next Importar continues', async () => {
    // The check is request 1, the first page of people request 2.
    fake.rateLimitAt = 3;
    await start({ stages: ['users', 'teams', 'clients'] });
    const stopped = await ended();

    expect(stopped.status).toBe('failed');
    expect(stopped.problem).toEqual({ code: 'rate_limited', detail: null });
    expect((await call(adminCookie, 'GET', '/company/imports/runrunit')).body).toMatchObject({
      hasUnfinishedRun: true,
    });

    fake.rateLimitAt = undefined;
    requests = [];
    await start({ stages: ['users', 'teams', 'clients'] });
    expect((await ended()).status).toBe('finished');
    // What was read before the 429 came from the saved answers.
    expect(requests.filter((path) => path === '/users?limit=100&page=1')).toEqual([]);
    const state = await call(adminCookie, 'GET', '/company/imports/runrunit');
    expect(state.body.hasUnfinishedRun).toBe(false);
  });

  it('Parar stops the run before its next request', async () => {
    const release = holdAnswers();
    await start({ stages: ['users', 'teams', 'clients', 'projects'] });

    const stopping = await call(adminCookie, 'POST', '/company/imports/stop');
    expect([stopping.status, stopping.body.run.status]).toEqual([200, 'stopping']);
    release();
    const run = await ended();

    expect(run.status).toBe('stopped');
    expect(run.problem).toBeNull();
    // At most the request in flight when Parar was pressed came back; nothing was asked after it.
    expect(requests.filter((path) => !path.startsWith('/users'))).toEqual([]);
    const again = await call(adminCookie, 'POST', '/company/imports/stop');
    expect([again.status, again.body.error.code]).toEqual([409, 'import_not_running']);
  });
});

describe('the initial password', () => {
  const INITIAL = 'senha-inicial-123';

  /** The people imported from Runrun.it into the admin's company. */
  async function importedPeople() {
    const refs = await db
      .select({ id: externalRefs.internalId })
      .from(externalRefs)
      .where(and(eq(externalRefs.companyId, admin.companyId), eq(externalRefs.entityType, 'user')));
    return db
      .select()
      .from(users)
      .where(
        inArray(
          users.id,
          refs.map((ref) => ref.id),
        ),
      );
  }

  it('lets the imported people log in with it, and choose their own at the first login', async () => {
    await start({ stages: ['users'], initialPassword: INITIAL });
    const run = await ended();

    const people = (await importedPeople()).filter((person) => person.isActive);
    expect(people.length).toBeGreaterThan(0);
    expect(run.passwordsSet).toBe(people.length);
    for (const person of people) expect(person.isPasswordChangeRequired).toBe(true);
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: people[0]!.username, password: INITIAL },
    });
    expect(login.statusCode).toBe(204);
    // Set by the administrator who started the run, like Redefinir senha.
    const resets = await db
      .select()
      .from(events)
      .where(and(eq(events.type, 'user.password_reset'), eq(events.actorId, admin.id)));
    expect(resets).toHaveLength(people.length);
  });

  it('never replaces a password a person already has', async () => {
    await start({ stages: ['users'], initialPassword: INITIAL });
    await ended();
    const before = await importedPeople();

    await start({ stages: ['users'], initialPassword: 'outra-senha-456' });
    const run = await ended();

    expect(run.passwordsSet).toBe(0);
    expect(await importedPeople()).toEqual(before);
  });

  it('is left out when the run sets none', async () => {
    await start({ stages: ['users'] });
    const run = await ended();

    expect(run.passwordsSet).toBeNull();
    expect((await importedPeople()).every((person) => person.passwordHash === null)).toBe(true);
  });

  it('needs Pessoas switched on, and the least length of any password', async () => {
    const withoutPeople = await start({ stages: ['clients'], initialPassword: INITIAL });
    const tooShort = await start({ stages: ['users'], initialPassword: 'curta' });

    expect([withoutPeople.status, tooShort.status]).toEqual([400, 400]);
    expect(requests).toEqual([]);
  });
});

describe('the credentials', () => {
  const SECRET_KEY = 'chave-secreta-que-nunca-aparece';
  const SECRET_TOKEN = 'token-secreto-que-nunca-aparece';
  const SECRET_PASSWORD = 'senha-inicial-que-nunca-aparece';

  it('never appear in an answer, an event, the error registry or the log', async () => {
    const answers: string[] = [];
    // Refused by Runrun.it, refused by validation, and a run that goes through.
    answers.push((await start({ appKey: SECRET_KEY, userToken: SECRET_TOKEN })).raw);
    answers.push((await start({ appKey: SECRET_KEY, userToken: SECRET_TOKEN, stages: [] })).raw);
    answers.push((await start({ stages: ['users'], initialPassword: SECRET_PASSWORD })).raw);
    await ended();
    answers.push((await call(adminCookie, 'GET', '/company/imports')).raw);
    answers.push((await call(adminCookie, 'GET', '/company/imports/runrunit')).raw);

    const stored = JSON.stringify([
      await db.select().from(events),
      await db.select().from(errorGroups),
      await db.select().from(errorOccurrences),
    ]);
    const everything = [...answers, stored, ...logLines].join('\n');
    expect(logLines.length).toBeGreaterThan(0);
    for (const secret of [
      SECRET_KEY,
      SECRET_TOKEN,
      SECRET_PASSWORD,
      FAKE_APP_KEY,
      FAKE_USER_TOKEN,
    ]) {
      expect(everything).not.toContain(secret);
    }
  });
});
