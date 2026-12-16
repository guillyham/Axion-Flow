// The task time manager groups actual timer, manual and imported records by company workday.
import { timeEntries } from '@rr/db';
import { newId } from '@rr/shared';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let admin: TestUser;
let member: TestUser;
let adminCookie: string;
let memberCookie: string;
let otherCookie: string;
let boardId: string;
let projectId: string;

async function call(cookie: string, method: 'GET' | 'POST', path: string, payload?: object) {
  return t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
}
async function post(path: string, payload: object, cookie = adminCookie) {
  const response = await call(cookie, 'POST', path, payload);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json();
}
function at(iso: string) {
  t.clock.advance(Date.parse(iso) - t.clock.now().getTime());
}
async function task(onBoard = boardId) {
  return post('/tasks', {
    boardId: onBoard,
    projectId,
    title: 'Tempo diário',
    assigneeIds: [admin.id],
  });
}
async function days(number: number, cookie = adminCookie) {
  const response = await call(cookie, 'GET', `/tasks/${number}/time/days`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json();
}
beforeAll(async () => {
  t = await buildTestApp();
  ({ admin, member } = await seedCompany(t.db, { timezone: 'America/Sao_Paulo' }));
  adminCookie = await loginAs(t.app, admin);
  memberCookie = await loginAs(t.app, member);
  otherCookie = await loginAs(t.app, (await seedCompany(t.db, { name: 'Outra empresa' })).admin);
  boardId = (await post('/boards', { name: 'Tempo por dia', memberIds: [member.id] })).id;
  await post(`/boards/${boardId}/stages`, { name: 'Trabalhando', timeBehaviour: 'counting' });
  projectId = await createTestProject(t.db, admin);
});
afterAll(async () => {
  await t?.close();
});

test('groups all people by recorded day, preserving adjustments and imported time separately', async () => {
  at('2026-12-01T12:00:00.000Z');
  const item = await task();
  await post(`/tasks/${item.number}/timer/start`, {});
  t.clock.advance(3600_000);
  await post(`/tasks/${item.number}/timer/pause`, {});
  await post(`/tasks/${item.number}/time-entries`, {
    workedOn: '2026-12-01',
    durationSeconds: -600,
  });
  await post(
    `/tasks/${item.number}/time-entries`,
    { workedOn: '2026-12-01', durationSeconds: 1200 },
    memberCookie,
  );
  // Imported totals have a stored workday but no play/pause timestamps.
  await t.db.insert(timeEntries).values({
    id: newId(),
    companyId: admin.companyId,
    taskId: item.id,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-01-01',
    durationSeconds: 7200,
    createdAt: t.clock.now(),
    updatedAt: t.clock.now(),
  });
  const unrelated = await task();
  await post(`/tasks/${unrelated.number}/time-entries`, {
    workedOn: '2026-12-01',
    durationSeconds: 999,
  });
  const daily = await days(item.number, memberCookie);
  expect(daily.people).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        userId: admin.id,
        items: expect.arrayContaining([
          expect.objectContaining({ workedOn: '2026-12-01', recordedSeconds: 3000 }),
        ]),
      }),
      expect.objectContaining({
        userId: member.id,
        items: expect.arrayContaining([
          expect.objectContaining({ workedOn: '2026-12-01', recordedSeconds: 1200 }),
        ]),
      }),
    ]),
  );
  expect(daily).toMatchObject({
    taskNumber: item.number,
    hasRunningTimer: false,
    items: [
      {
        workedOn: '2026-12-01',
        timerSeconds: 3600,
        manualSeconds: 600,
        importedSeconds: 0,
        totalSeconds: 4200,
      },
      {
        workedOn: '2026-01-01',
        timerSeconds: 0,
        manualSeconds: 0,
        importedSeconds: 7200,
        totalSeconds: 7200,
      },
    ],
  });
});

test('splits an active timer at company midnight and keeps the same totals after pause', async () => {
  at('2026-12-01T02:30:00.000Z');
  const item = await task();
  await post(`/tasks/${item.number}/timer/start`, {});
  t.clock.advance(3600_000);
  const expected = [
    {
      workedOn: '2026-12-01',
      timerSeconds: 1800,
      manualSeconds: 0,
      importedSeconds: 0,
      totalSeconds: 1800,
    },
    {
      workedOn: '2026-11-30',
      timerSeconds: 1800,
      manualSeconds: 0,
      importedSeconds: 0,
      totalSeconds: 1800,
    },
  ];
  const running = await days(item.number);
  expect(
    running.people[0].items.every((day: { recordedSeconds: number }) => day.recordedSeconds === 0),
  ).toBe(true);
  expect(running).toMatchObject({
    taskNumber: item.number,
    hasRunningTimer: true,
    items: expected,
  });
  await post(`/tasks/${item.number}/timer/pause`, {});
  expect(await days(item.number)).toMatchObject({
    taskNumber: item.number,
    hasRunningTimer: false,
    items: expected,
  });
});

// Regression: Ajustar tempo asked for the whole history every 5 seconds while a timer ran, to move
// the running day's figures. The answer now carries each running timer's counted snapshot and the
// day it counts on, so the browser ticks that day itself until the snapshot's next boundary.
test('a running timer comes with its counted snapshot and the day it counts on', async () => {
  at('2026-12-02T13:00:00.000Z');
  const item = await task();
  await post(`/tasks/${item.number}/timer/start`, {});
  t.clock.advance(600_000);

  const running = await days(item.number);

  expect(running.running).toEqual([
    {
      userId: admin.id,
      workedOn: '2026-12-02',
      runningTime: expect.objectContaining({ seconds: 600, asOf: '2026-12-02T13:10:00.000Z' }),
    },
  ]);
  await post(`/tasks/${item.number}/timer/pause`, {});
  expect((await days(item.number)).running).toEqual([]);
});

// Bug 2026-12-16, task 64319: with the day's only time on a timer still running, nothing could be
// subtracted, because the limit was the finished entries alone.
test('time a running timer has counted can be subtracted, and no more than that', async () => {
  at('2026-12-02T13:00:00.000Z');
  const item = await task();
  await post(`/tasks/${item.number}/timer/start`, {});
  t.clock.advance(3600_000);
  const subtract = (durationSeconds: number) =>
    call(adminCookie, 'POST', `/tasks/${item.number}/time-entries`, {
      workedOn: '2026-12-02',
      durationSeconds,
    });

  const tooMuch = await subtract(-3601);
  const enough = await subtract(-1200);
  const overTheRest = await subtract(-2401);

  expect([tooMuch.statusCode, enough.statusCode, overTheRest.statusCode]).toEqual([422, 201, 422]);
  expect(tooMuch.json().error.code).toBe('time_below_zero');
  expect((await days(item.number)).items[0].totalSeconds).toBe(2400);
  await post(`/tasks/${item.number}/timer/pause`, {});
  expect((await days(item.number)).items[0].totalSeconds).toBe(2400);
});

test('requires task visibility and a login; a task without records has an empty history', async () => {
  const privateBoard = await post('/boards', { name: 'Tempo privado' });
  const item = await task(privateBoard.id);
  expect(await days(item.number)).toEqual({
    taskNumber: item.number,
    hasRunningTimer: false,
    items: [],
    people: [],
    running: [],
  });
  const path = `/tasks/${item.number}/time/days`;
  expect((await call('', 'GET', path)).statusCode).toBe(401);
  expect((await call(memberCookie, 'GET', path)).statusCode).toBe(404);
  expect((await call(otherCookie, 'GET', path)).statusCode).toBe(404);
  await post(`/tasks/${item.number}/followers`, { userId: member.id });
  expect((await days(item.number, memberCookie)).items).toEqual([]);
});
