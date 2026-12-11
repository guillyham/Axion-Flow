// Hours in history answers follow `time.see_others`, like the time list and the time reports:
// without it a person's answers count only their own time; with it, everyone's they may see.
import { afterEach, beforeEach, expect, test } from 'vitest';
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
let admin: TestUser;
let member: TestUser;
let manager: TestUser;
let adminCookie: string;
let projectId: string;

beforeEach(async () => {
  t = await buildTestApp();
  ({ admin, member } = await seedCompany(t.db));
  // Gestor's built-in profile has `time.see_others`; Membro's does not.
  manager = await createTestUser(t.db, admin, { role: 'manager', name: 'Gina Gestora' });
  projectId = await createTestProject(t.db, admin, 'Projeto das horas');
  adminCookie = await loginAs(t.app, admin);
});
afterEach(async () => t.close());

async function callApi(method: 'GET' | 'POST', path: string, cookie: string, payload?: object) {
  return t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
}

async function ask(question: string, cookie: string) {
  const response = await callApi('GET', `/ask?${new URLSearchParams({ q: question })}`, cookie);
  expect(response.statusCode, response.body).toBe(200);
  return response.json();
}

/** A board everyone sees, with one task where Ana logged 3 h and Márcio 1 h in November 2026. */
async function sharedTaskWithEveryonesTime() {
  const board = await callApi('POST', '/boards', adminCookie, {
    name: 'Entregas',
    memberIds: [member.id, manager.id],
  });
  expect(board.statusCode, board.body).toBe(201);
  const task = await callApi('POST', '/tasks', adminCookie, {
    boardId: board.json().id,
    projectId,
    title: 'Tarefa comum',
  });
  expect(task.statusCode, task.body).toBe(201);
  for (const [userId, hours] of [
    [admin.id, 3],
    [member.id, 1],
  ] as const) {
    const logged = await callApi('POST', `/tasks/${task.json().number}/time-entries`, adminCookie, {
      workedOn: '2026-11-10',
      durationSeconds: hours * 3600,
      userId,
    });
    expect(logged.statusCode, logged.body).toBeLessThan(300);
  }
}

test("a person without time.see_others does not get another person's hours from /ask", async () => {
  await sharedTaskWithEveryonesTime();
  const memberCookie = await loginAs(t.app, member);
  const direct = await callApi(
    'GET',
    `/time-entries?userId=${admin.id}&from=2026-11-01&to=2026-11-30`,
    memberCookie,
  );
  expect(direct.statusCode).toBe(403);

  const body = await ask('quantas horas a ana trabalhou em novembro de 2026?', memberCookie);

  expect(JSON.stringify(body.totals)).not.toContain('Ana Admin');
  expect(body.totals).toEqual({
    hours: 0,
    taskCount: 0,
    people: [],
    isOwnTimeOnly: true,
    timeReach: 'own',
  });
});

test('without time.see_others, hours and "quem mais trabalhou" count only the asker\'s own time', async () => {
  await sharedTaskWithEveryonesTime();
  const memberCookie = await loginAs(t.app, member);

  const hours = await ask('quantas horas no quadro entregas?', memberCookie);
  const ranking = await ask('quem mais trabalhou no quadro entregas?', memberCookie);

  const ownTime = {
    hours: 1,
    taskCount: 1,
    people: [{ name: 'Márcio Membro', hours: 1 }],
    isOwnTimeOnly: true,
    timeReach: 'own',
  };
  expect(hours.totals).toEqual(ownTime);
  expect(ranking.totals).toEqual(ownTime);
});

test("a person with time.see_others still gets everyone's hours from /ask", async () => {
  await sharedTaskWithEveryonesTime();
  const managerCookie = await loginAs(t.app, manager);

  const named = await ask('quantas horas a ana trabalhou em novembro de 2026?', managerCookie);
  const ranking = await ask('quem mais trabalhou no quadro entregas?', managerCookie);

  expect(named.totals).toEqual({
    hours: 3,
    taskCount: 1,
    people: [{ name: 'Ana Admin', hours: 3 }],
    isOwnTimeOnly: false,
    timeReach: 'all',
  });
  expect(ranking.totals).toEqual({
    hours: 4,
    taskCount: 1,
    people: [
      { name: 'Ana Admin', hours: 3 },
      { name: 'Márcio Membro', hours: 1 },
    ],
    isOwnTimeOnly: false,
    timeReach: 'all',
  });
});
