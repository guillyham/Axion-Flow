// A task description has one editor; leases expire and stale editors cannot overwrite a successor.
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';

let t: TestApp;
let first: string;
let second: string;
let outside: string;
let number: number;
const leaseA = '11111111-1111-4111-8111-111111111111';
const leaseB = '22222222-2222-4222-8222-222222222222';
async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH',
  suffix: string,
  payload?: object,
) {
  return t.app.inject({
    method,
    url: `/api/v1/tasks/${number}${suffix}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
}
beforeAll(async () => {
  t = await buildTestApp();
  const { admin, member } = await seedCompany(t.db);
  first = await loginAs(t.app, admin);
  second = await loginAs(t.app, member);
  outside = await loginAs(t.app, (await seedCompany(t.db)).admin);
  const board = await t.app.inject({
    method: 'POST',
    url: '/api/v1/boards',
    headers: { cookie: first },
    payload: { name: 'Single editor', memberIds: [member.id] },
  });
  const task = await t.app.inject({
    method: 'POST',
    url: '/api/v1/tasks',
    headers: { cookie: first },
    payload: {
      boardId: board.json().id,
      projectId: await createTestProject(t.db, admin),
      title: 'Description lease',
    },
  });
  number = task.json().number;
});
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  await call(first, 'POST', '/description-edit/release', { leaseId: leaseA });
  await call(second, 'POST', '/description-edit/release', { leaseId: leaseB });
});

test('only one racing editor acquires the task, and description writes require its lease', async () => {
  const before = (await call(first, 'GET', '')).json();
  const answers = await Promise.all([
    call(first, 'POST', '/description-edit', { leaseId: leaseA }),
    call(second, 'POST', '/description-edit', { leaseId: leaseB }),
  ]);
  expect(answers.map((response) => response.statusCode).sort()).toEqual([200, 409]);
  const winner = answers[0]!.statusCode === 200 ? first : second;
  const loser = winner === first ? second : first;
  const leaseId = winner === first ? leaseA : leaseB;
  expect((await call(loser, 'PATCH', '', { description: 'Cannot overwrite' })).statusCode).toBe(
    409,
  );
  expect((await call(winner, 'PATCH', '', { description: 'Wrong tab' })).statusCode).toBe(409);
  expect((await call(first, 'GET', '')).json().version).toBe(before.version);
  expect(
    (await call(winner, 'PATCH', '', { description: 'Saved by owner', editLeaseId: leaseId }))
      .statusCode,
  ).toBe(200);
  expect((await call(winner, 'POST', '/description-edit/release', { leaseId })).statusCode).toBe(
    204,
  );
  expect((await call(first, 'GET', '/description-edit')).json().editor).toBeNull();
});

test('heartbeats renew ownership; expiry allows a successor, never a stale write or release', async () => {
  expect((await call(first, 'POST', '/description-edit', { leaseId: leaseA })).statusCode).toBe(
    200,
  );
  t.clock.advance(60_000);
  expect(
    (await call(first, 'POST', '/description-edit/heartbeat', { leaseId: leaseA })).statusCode,
  ).toBe(200);
  t.clock.advance(60_000);
  expect((await call(second, 'POST', '/description-edit', { leaseId: leaseB })).statusCode).toBe(
    409,
  );
  t.clock.advance(31_000);
  expect((await call(second, 'POST', '/description-edit', { leaseId: leaseB })).statusCode).toBe(
    200,
  );
  expect(
    (await call(first, 'PATCH', '', { description: 'Stale owner', editLeaseId: leaseA }))
      .statusCode,
  ).toBe(409);
  expect(
    (await call(first, 'POST', '/description-edit/release', { leaseId: leaseA })).statusCode,
  ).toBe(204);
  expect((await call(first, 'POST', '/description-edit', { leaseId: leaseA })).statusCode).toBe(
    409,
  );
  await call(second, 'POST', '/description-edit/release', { leaseId: leaseB });
  expect(
    (await call(first, 'PATCH', '', { description: 'Expired edit', editLeaseId: leaseA }))
      .statusCode,
  ).toBe(409);
});

test('ownership is never exposed to hidden tasks or unauthenticated callers', async () => {
  expect((await call(outside, 'GET', '/description-edit')).statusCode).toBe(404);
  expect((await call(outside, 'POST', '/description-edit', { leaseId: leaseA })).statusCode).toBe(
    404,
  );
  expect((await call('', 'GET', '/description-edit')).statusCode).toBe(401);
});
