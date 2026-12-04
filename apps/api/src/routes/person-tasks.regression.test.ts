// A teammate's profile keeps the viewer's visibility on every task page, count and search.
import { newId } from '@rr/shared';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let subject: TestUser;
let viewer: TestUser;
let subjectCookie: string;
let viewerCookie: string;
let guestCookie: string;
let otherCookie: string;
let guest: TestUser;
let sharedBoardId: string;
let hiddenTaskNumber: number;
const visible: Record<string, number[]> = { open: [], done: [] };

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  payload?: object,
) {
  return t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
}
async function create(path: string, payload: object) {
  const response = await call(subjectCookie, 'POST', path, payload);
  expect(response.statusCode, response.body).toBe(201);
  return response.json();
}

beforeAll(async () => {
  t = await buildTestApp();
  const company = await seedCompany(t.db);
  subject = company.admin;
  viewer = company.member;
  subjectCookie = await loginAs(t.app, subject);
  viewerCookie = await loginAs(t.app, company.member);
  guest = await createTestUser(t.db, subject, { role: 'guest' });
  guestCookie = await loginAs(t.app, guest);
  otherCookie = await loginAs(t.app, (await seedCompany(t.db, { name: 'Outra empresa' })).admin);
  const shared = await create('/boards', {
    name: 'Profile shared',
    memberIds: [company.member.id],
  });
  sharedBoardId = shared.id;
  const hidden = await create('/boards', { name: 'Profile private' });
  const projectId = await createTestProject(t.db, subject);
  for (const [board, isVisible] of [
    [shared, true],
    [hidden, false],
  ] as const) {
    const done = await create(`/boards/${board.id}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    });
    for (const state of ['open', 'open', 'done']) {
      const task = await create('/tasks', {
        boardId: board.id,
        projectId,
        title: `Profile ${isVisible ? 'shared' : 'secret'} ${state}`,
        assigneeIds: [subject.id],
      });
      const followed = await call(subjectCookie, 'POST', `/tasks/${task.number}/followers`, {
        userId: subject.id,
      });
      expect([201, 409]).toContain(followed.statusCode);
      if (state === 'done') {
        const moved = await call(subjectCookie, 'POST', `/tasks/${task.number}/move`, {
          stageId: done.id,
        });
        expect(moved.statusCode, moved.body).toBe(200);
      }
      if (isVisible) visible[state]!.push(task.number);
      else hiddenTaskNumber = task.number;
    }
  }
});
afterAll(async () => {
  await t?.close();
});

test('profile details require login and use the viewer company and person visibility', async () => {
  const ownCompany = await call(viewerCookie, 'GET', `/users/${subject.id}`);
  expect(ownCompany.statusCode, ownCompany.body).toBe(200);
  expect(ownCompany.json()).toMatchObject({ id: subject.id, name: subject.name });
  expect(ownCompany.body).not.toContain('passwordHash');
  expect((await call('', 'GET', `/users/${subject.id}`)).statusCode).toBe(401);
  expect((await call(otherCookie, 'GET', `/users/${subject.id}`)).statusCode).toBe(404);
  expect((await call(guestCookie, 'GET', `/users/${subject.id}`)).statusCode).toBe(404);
  expect((await call(guestCookie, 'GET', `/users/${guest.id}`)).statusCode).toBe(200);
  expect((await call(viewerCookie, 'GET', `/users/${newId()}`)).statusCode).toBe(404);
});

test.each(['assignedTo', 'createdBy', 'followedBy'])(
  '%s pages, badges and search exclude inaccessible tasks',
  async (filter) => {
    for (const stageKind of ['open', 'done']) {
      const query = new URLSearchParams({
        [filter]: subject.id,
        stageKind,
        search: 'Profile',
        order: 'number',
        limit: '1',
      });
      const numbers: number[] = [];
      let cursor: string | null = null;
      do {
        if (cursor) query.set('cursor', cursor);
        const response = await call(viewerCookie, 'GET', `/tasks?${query}`);
        expect(response.statusCode, response.body).toBe(200);
        const page = response.json();
        expect(response.body).not.toContain('secret');
        numbers.push(...page.items.map((task: { number: number }) => task.number));
        cursor = page.nextCursor;
      } while (cursor);
      expect(numbers).toEqual(visible[stageKind]);
      query.delete('cursor');
      query.delete('limit');
      query.delete('order');
      const count = await call(viewerCookie, 'GET', `/tasks/count?${query}`);
      expect(count.statusCode).toBe(200);
      expect(count.json()).toEqual({ count: visible[stageKind]!.length });
      query.set('search', 'secret');
      const hiddenSearch = await call(viewerCookie, 'GET', `/tasks?${query}`);
      expect(hiddenSearch.json().items).toEqual([]);
      expect((await call(viewerCookie, 'GET', `/tasks/count?${query}`)).json()).toEqual({
        count: 0,
      });
    }
    expect((await call(viewerCookie, 'GET', `/tasks/${hiddenTaskNumber}`)).statusCode).toBe(404);
  },
);

test('a profile never keeps tasks visible after the viewer loses board access', async () => {
  const removed = await call(
    subjectCookie,
    'DELETE',
    `/boards/${sharedBoardId}/members/${viewer.id}`,
  );
  expect(removed.statusCode, removed.body).toBe(204);
  for (const filter of ['assignedTo', 'createdBy', 'followedBy']) {
    const query = new URLSearchParams({ [filter]: subject.id, search: 'Profile' });
    expect((await call(viewerCookie, 'GET', `/tasks?${query}`)).json().items).toEqual([]);
    expect((await call(viewerCookie, 'GET', `/tasks/count?${query}`)).json()).toEqual({ count: 0 });
  }
});
