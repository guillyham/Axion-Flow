// `POST /slow-loads`: what the browser felt as slow goes to the lag log, with who and where.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SLOW_LOAD_REPORTS_PER_MINUTE } from '@rr/shared';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

const folder = useTempDir('lag-log', { per: 'file' });
let t: TestApp;
let admin: TestUser;
let member: TestUser;
let cookie: string;

beforeAll(async () => {
  t = await buildTestApp({ lagLogDir: folder.path });
  ({ admin } = await seedCompany(t.db));
  member = await createTestUser(t.db, admin);
  cookie = await loginAs(t.app, member);
});
afterAll(() => t?.close());
beforeEach(() => t.clock.advance(60_000));

const slowBoard = {
  kind: 'request',
  path: '/api/v1/tasks/cards?search=segredo',
  startedMsAgo: 21_000,
  ms: 20_000,
  phases: { queued: 15_000, connecting: 0, waiting: 4_500, downloading: 500 },
  protocol: 'h2',
  bytes: 48_000,
};
const report = { page: '/boards/1', appBuild: 'test', inBackground: false, loads: [slowBoard] };

function send(payload: unknown, headers: Record<string, string> = { cookie }) {
  return t.app.inject({
    method: 'POST',
    url: '/api/v1/slow-loads',
    headers,
    payload: payload as object,
  });
}

async function logged(): Promise<Record<string, unknown>[]> {
  const [file] = await readdir(folder.path);
  if (file === undefined) return [];
  const text = await readFile(join(folder.path, file), 'utf8');
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

test('a slow load is logged with who, where, when it began and where the time went', async () => {
  expect((await send(report)).statusCode).toBe(204);

  await expect.poll(logged).toMatchObject([
    {
      kind: 'browser_request',
      userId: member.id,
      page: '/boards/1',
      path: '/api/v1/tasks/cards',
      startedAt: new Date(t.clock.now().getTime() - 21_000).toISOString(),
      ms: 20_000,
      phases: slowBoard.phases,
      protocol: 'h2',
    },
  ]);
  expect(JSON.stringify(await logged())).not.toContain('segredo');
});

test('nobody signed in gets 401, and a report of another shape 400', async () => {
  expect((await send(report, {})).statusCode).toBe(401);
  expect((await send({ ...report, loads: [] })).statusCode).toBe(400);
  expect((await send({ ...report, password: 'x' })).statusCode).toBe(400);
});

test('past the limit of a minute, a person gets 429', async () => {
  const statuses: number[] = [];
  for (let sent = 0; sent <= SLOW_LOAD_REPORTS_PER_MINUTE; sent += 1) {
    statuses.push((await send(report)).statusCode);
  }
  expect(statuses.filter((status) => status === 204)).toHaveLength(SLOW_LOAD_REPORTS_PER_MINUTE);
  expect(statuses.at(-1)).toBe(429);
});

test('a server without a lag log accepts the report and drops it', async () => {
  const plain = await buildTestApp({ db: t.db });
  try {
    const answer = await plain.app.inject({
      method: 'POST',
      url: '/api/v1/slow-loads',
      headers: { cookie },
      payload: report,
    });
    expect(answer.statusCode).toBe(204);
  } finally {
    await plain.close();
  }
});

test('every signed-in person may report, whatever their profile: no permission key is asked', async () => {
  const guest = await createTestUser(t.db, admin, { role: 'guest' });
  const emptyProfile = await t.app.inject({
    method: 'POST',
    url: '/api/v1/permission-profiles',
    headers: { cookie: await loginAs(t.app, admin) },
    payload: { name: 'Sem nenhuma permissão' },
  });
  const bound = await createTestUser(t.db, admin);
  await t.app.inject({
    method: 'PUT',
    url: `/api/v1/permission-profiles/${emptyProfile.json().id}/people`,
    headers: { cookie: await loginAs(t.app, admin) },
    payload: { userIds: [bound.id] },
  });

  const asGuest = await send(report, { cookie: await loginAs(t.app, guest) });
  const asEmptyProfile = await send(report, { cookie: await loginAs(t.app, bound) });

  expect(asGuest.statusCode).toBe(204);
  expect(asEmptyProfile.statusCode).toBe(204);
});
