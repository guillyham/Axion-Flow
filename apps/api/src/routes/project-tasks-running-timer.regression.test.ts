// Bug 2026-12-14 (owner report from production, task 64290): a project's Tarefas showed 00h00 in
// Atividade and 0% in Progresso for a task whose only time was a timer still running since three
// days before, while its screen showed 9h57. A running timer's entry keeps 0 seconds until it
// stops; the board and the task screen count it to now on its person's working hours, but the
// table (and its export, which shares the rows) added up the stopped entries only. Now each row
// counts the running timers too, as the board does (board-time.ts, `projectTimer`).
import { localDate } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let cookie: string;
let adminId: string;
let projectId: string;
let boardId: string;

async function call(method: 'GET' | 'POST', path: string, payload?: object): Promise<any> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.body === '' ? null : res.json();
}

const sum = (seconds: number[]) => seconds.reduce((total, value) => total + value, 0);

async function rowOf(number: number) {
  const page = await call('GET', `/projects/${projectId}/tasks`);
  return page.items.find((task: { number: number }) => task.number === number);
}

beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  const { admin } = await seedCompany(t.db);
  adminId = admin.id;
  cookie = await loginAs(app, admin);
  const client = await call('POST', '/clients', { name: 'Cliente Exemplo' });
  projectId = (await call('POST', '/projects', { clientId: client.id, name: 'Versão Especial' }))
    .id;
  boardId = (await call('POST', '/boards', { name: 'Sprint' })).id;
  await call('POST', `/boards/${boardId}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
});

afterAll(async () => {
  await t.close();
});

test('a task whose only time is a running timer shows that time in Atividade and Progresso', async () => {
  const task = await call('POST', '/tasks', {
    boardId,
    projectId,
    title: 'Timer ainda rodando',
    estimateMinutes: 120,
  });
  await call('POST', `/tasks/${task.number}/timer/start`);

  // Nobody has a working schedule here, so every second of the hour counts.
  t.clock.advance(60 * 60 * 1000);
  const row = await rowOf(task.number);

  expect(row.workedSeconds).toBe(60 * 60);
  expect(row.activitySeconds).toBe(60 * 60);
  expect(sum(row.activityByDay)).toBe(60 * 60);
  await call('POST', `/tasks/${task.number}/timer/pause`);
});

test('the running time adds to the time already stopped', async () => {
  const task = await call('POST', '/tasks', {
    boardId,
    projectId,
    title: 'Tempo parado e rodando',
    estimateMinutes: 120,
  });
  const today = localDate(t.clock.now(), 'America/Sao_Paulo');
  await call('POST', `/tasks/${task.number}/time-entries`, {
    userId: adminId,
    workedOn: today,
    durationSeconds: 30 * 60,
  });
  await call('POST', `/tasks/${task.number}/timer/start`);

  t.clock.advance(15 * 60 * 1000);
  const row = await rowOf(task.number);

  expect(row.workedSeconds).toBe(45 * 60);
  expect(row.activitySeconds).toBe(45 * 60);
  await call('POST', `/tasks/${task.number}/timer/pause`);
});

test('once paused, the time is counted once, not twice', async () => {
  const task = await call('POST', '/tasks', { boardId, projectId, title: 'Pausada depois' });
  await call('POST', `/tasks/${task.number}/timer/start`);
  t.clock.advance(20 * 60 * 1000);
  await call('POST', `/tasks/${task.number}/timer/pause`);

  const row = await rowOf(task.number);

  expect(row.workedSeconds).toBe(20 * 60);
  expect(row.activitySeconds).toBe(20 * 60);
});
