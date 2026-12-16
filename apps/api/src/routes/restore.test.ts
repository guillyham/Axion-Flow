// Restaurar backup over HTTP: the api passing on to a restore program, both real apps listening,
// with what the program does played by a fake (apps/worker/src/restore tests the real one). Who may
// call, pieces arriving byte for byte, and the app closed to everyone while it restores.
import { randomBytes } from 'node:crypto';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { newId, type RestoreStateResponse } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { RestoreActions } from '../restore/restore-actions.js';
import { buildRestoreApp } from '../restore/restore-app.js';
import { storeRestore, type StoredRestore } from '../restore/restore-state.js';
import { buildTestApp, loginAs, seedCompany, testConfig, type TestApp } from '../test/helpers.js';

const backups = useTempDir('restore-routes');
const url = '/api/v1/company/backups/restore';
const token = 'o-token-de-quem-restaura';

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let program: FastifyInstance;
let api: TestApp;
let admin: string;
let member: string;
let state: RestoreStateResponse | null;
let received: { offset: number; piece: Buffer }[];
let started: unknown[];
let isClosed: boolean;
const onDatabaseReplaced = vi.fn();

const aState = (changes: Partial<RestoreStateResponse> = {}): RestoreStateResponse => ({
  id: newId(),
  phase: 'uploading',
  fileName: 'axion-flow-backup-2026-12-16-1020.tar',
  sizeBytes: 3_000_000,
  receivedBytes: 0,
  overview: null,
  refusal: null,
  stage: null,
  stages: [],
  percent: null,
  failure: null,
  safetyBackupFileName: null,
  ...changes,
});

const actions: RestoreActions = {
  current: () => state,
  isClosed: () => isClosed,
  holdsToken: (given) => given === token,
  beginUpload: async (body) => (state = aState(body)),
  receivePiece: async (_id, offset, piece) => {
    received.push({ offset, piece });
    return (state = { ...state!, receivedBytes: offset + piece.length });
  },
  check: async () => (state = { ...state!, phase: 'checking', percent: 0 }),
  start: async (...given) => {
    started.push(given);
    await close();
    return { token };
  },
  discard: async () => {
    state = null;
  },
};

/** What the restore program keeps in the backups folder, which the api looks at. */
const stored = (changes: Partial<StoredRestore>): StoredRestore => ({
  state: aState({ phase: 'running', stage: 'database', stages: ['database', 'finishing'] }),
  isClosed: true,
  run: null,
  ...changes,
});

async function close(): Promise<void> {
  isClosed = true;
  state = stored({}).state;
  await storeRestore(backups.path, stored({}));
}

beforeEach(async () => {
  state = null;
  received = [];
  started = [];
  isClosed = false;
  onDatabaseReplaced.mockClear();
  testDb = await createTestDb();
  program = await buildRestoreApp({
    db: testDb.db,
    config: { ...testConfig, backupsDir: backups.path },
    actions,
  });
  const restoreUrl = await program.listen({ port: 0, host: '127.0.0.1' });
  api = await buildTestApp({
    db: testDb.db,
    backupsDir: backups.path,
    restoreUrl,
    onDatabaseReplaced,
  });
  const company = await seedCompany(testDb.db);
  admin = await loginAs(api.app, company.admin);
  member = await loginAs(api.app, company.member);
});

afterEach(async () => {
  await api.close();
  await program.close();
  await testDb.drop();
});

const as = (cookie: string) => ({ headers: { cookie } });

test('an administrator sends the file, has it checked and restores it', async () => {
  const call = (method: 'POST' | 'DELETE', path: string, payload?: object) =>
    api.app.inject({ method, url: `${url}${path}`, ...as(admin), ...(payload ? { payload } : {}) });
  expect((await api.app.inject({ url, ...as(admin) })).json()).toEqual({ state: null });

  const begun = await call('POST', '', { fileName: 'b.tar', sizeBytes: 3_000_000 });
  expect(begun.statusCode).toBe(201);
  const { id } = begun.json() as { id: string };
  const piece = randomBytes(3_000_000);
  const put = await api.app.inject({
    method: 'PUT',
    url: `${url}/${id}/pieces?offset=0`,
    headers: { cookie: admin, 'content-type': 'application/octet-stream' },
    payload: piece,
  });
  expect(put.json()).toMatchObject({ receivedBytes: 3_000_000 });
  expect(received).toHaveLength(1);
  expect(received[0]!.piece.equals(piece)).toBe(true);

  const fileKeys = [
    { part: 'database.dump.age', fileKey: randomBytes(16).toString('base64') },
  ] as const;
  const checked = await call('POST', `/${id}/check`, { fileKeys });
  expect(checked.statusCode).toBe(202);
  expect(checked.json()).toMatchObject({ phase: 'checking' });

  const choices = { includesDatabase: true, includesFiles: false };
  const refused = await call('POST', `/${id}/start`, { ...choices, confirmation: 'restaurar' });
  expect(refused.statusCode).toBe(400);
  const nothing = { includesDatabase: false, includesFiles: false, confirmation: 'RESTAURAR' };
  expect((await call('POST', `/${id}/start`, nothing)).statusCode).toBe(400);
  expect(started).toEqual([]);

  const start = await call('POST', `/${id}/start`, { ...choices, confirmation: 'RESTAURAR' });
  expect(start.statusCode).toBe(202);
  expect(start.json()).toEqual({ token });
  expect(started[0]).toMatchObject([id, { name: expect.any(String) }, choices]);

  // Closed from that very moment, for the one restoring too, but for the state with the token.
  expect((await api.app.inject({ url: '/api/v1/boards', ...as(admin) })).statusCode).toBe(503);
  const followed = await api.app.inject({ url, headers: { 'x-restore-token': token } });
  expect(followed.json()).toMatchObject({ state: { phase: 'running', stage: 'database' } });
});

test('to anyone else it is not there, and the program checks by itself too', async () => {
  for (const app of [api.app, program]) {
    const calls = [
      { method: 'GET', url },
      { method: 'POST', url, payload: { fileName: 'b.tar', sizeBytes: 10 } },
      { method: 'DELETE', url: `/api/v1/company/backups/restore/${newId()}` },
    ] as const;
    for (const call of calls) {
      expect((await app.inject({ ...call, ...as(member) })).statusCode).toBe(404);
      expect((await app.inject(call)).statusCode).toBe(401);
    }
  }
  expect(state).toBeNull();
});

test('while it restores everyone is told so, and nobody’s login is looked up', async () => {
  await close();
  await vi.waitFor(async () => {
    const answer = await api.app.inject({ url: '/api/v1/boards', ...as(member) });
    expect(answer.statusCode).toBe(503);
    expect(answer.json()).toMatchObject({ error: { code: 'restoring' } });
  }, 5000);

  const query = vi.spyOn(testDb.db.$client, 'query');
  for (const app of [api.app, program]) {
    const me = await app.inject({ url: '/api/v1/auth/me', ...as(admin) });
    expect(me.statusCode).toBe(503);
    const guessed = await app.inject({ url, headers: { 'x-restore-token': 'outro' } });
    expect(guessed.statusCode).toBe(503);
    expect((await app.inject({ url, ...as(admin) })).statusCode).toBe(503);
  }
  expect(query).not.toHaveBeenCalled();
  expect((await api.app.inject({ url: '/api/v1/health' })).statusCode).toBe(200);

  // It failed: the same data is there, so the app goes on as it was.
  isClosed = false;
  await storeRestore(
    backups.path,
    stored({ isClosed: false, state: aState({ phase: 'failed', failure: 'database_failed' }) }),
  );
  await vi.waitFor(async () => {
    const answer = await api.app.inject({ url: '/api/v1/boards', ...as(member) });
    expect(answer.statusCode).toBe(200);
  }, 5000);
  expect(onDatabaseReplaced).not.toHaveBeenCalled();
  // Whoever restored may have lost their session, and still hears how it ended.
  const ended = await api.app.inject({ url, headers: { 'x-restore-token': token } });
  expect(ended.statusCode).toBe(200);
  const guessed = await api.app.inject({ url, headers: { 'x-restore-token': 'outro' } });
  expect(guessed.statusCode).toBe(404);
});

test('with the database replaced the process starts anew, and answers nothing till then', async () => {
  await close();
  await vi.waitFor(
    async () =>
      expect((await api.app.inject({ url: '/api/v1/boards', ...as(admin) })).statusCode).toBe(503),
    5000,
  );

  const run = {
    startedAt: new Date().toISOString(),
    startedBy: { id: newId(), name: 'Ana', companyId: newId() },
    tokenHash: '',
    includesDatabase: true,
    includesFiles: true,
    grantsSql: null,
    keptRuns: [],
    transactionId: '1',
  };
  await storeRestore(
    backups.path,
    stored({ isClosed: false, run, state: aState({ phase: 'succeeded' }) }),
  );

  await vi.waitFor(() => expect(onDatabaseReplaced).toHaveBeenCalledOnce(), 5000);
  expect((await api.app.inject({ url: '/api/v1/boards', ...as(admin) })).statusCode).toBe(503);
});

test('a program that does not answer is said so, and a server without one offers nothing', async () => {
  await program.close();
  const answer = await api.app.inject({ url, ...as(admin) });
  expect(answer.statusCode).toBe(503);
  expect(answer.json()).toMatchObject({ error: { code: 'restore_unavailable' } });
  const overview = { url: '/api/v1/company/backups', ...as(admin) };
  expect((await api.app.inject(overview)).json()).toMatchObject({ canRestore: true });
});
