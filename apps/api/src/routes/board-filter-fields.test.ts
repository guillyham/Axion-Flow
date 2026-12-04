// The board filters that came with tags and clients, and the urgent filter behind the board's ⚠
// (plan 2026-11-28-board-paging, filters on the server): `tagIds`, `clientIds` and `urgent` on
// `GET /tasks` and `GET /boards/:id/task-counts`, each keeping only the tasks that match.
import { tasks } from '@rr/db';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let cookie: string;
let boardId: string;
let backlogId: string;

async function ok(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object): Promise<any> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.body === '' ? null : res.json();
}

const listed = async (query: string): Promise<string[]> =>
  (await ok('GET', `/tasks?boardId=${boardId}&${query}`)).items
    .map((task: any) => task.title)
    .sort();

let tagId: string;
let otherTagId: string;
let clientId: string;

beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  const { admin } = await seedCompany(t.db);
  cookie = await loginAs(app, admin);
  const board = await ok('POST', '/boards', { name: 'Quadro dos filtros' });
  boardId = board.id;
  backlogId = board.stages[0].id;

  tagId = (await ok('POST', '/tags', { name: 'boleto' })).id;
  otherTagId = (await ok('POST', '/tags', { name: 'apk' })).id;
  clientId = (await ok('POST', '/clients', { name: 'Cliente A' })).id;
  const otherClientId = (await ok('POST', '/clients', { name: 'Cliente B' })).id;
  const project = await ok('POST', '/projects', { clientId, name: 'Projeto A' });
  const otherProject = await ok('POST', '/projects', { clientId: otherClientId, name: 'B' });

  const tagged = await ok('POST', '/tasks', {
    boardId,
    projectId: otherProject.id,
    title: 'Com boleto',
    isUrgent: true,
  });
  await ok('PUT', `/tasks/${tagged.number}/tags`, { tagIds: [tagId] });
  const otherTagged = await ok('POST', '/tasks', {
    boardId,
    projectId: otherProject.id,
    title: 'Com apk',
  });
  await ok('PUT', `/tasks/${otherTagged.number}/tags`, { tagIds: [otherTagId] });
  await ok('POST', '/tasks', { boardId, title: 'Do cliente A', projectId: project.id });
  await ok('POST', '/tasks', { boardId, title: 'Do cliente B', projectId: otherProject.id });
  const bare = await ok('POST', '/tasks', {
    boardId,
    projectId: otherProject.id,
    title: 'Sem nada',
  });
  // Every new task belongs to a project; older data and imports may still have none.
  await t.db.update(tasks).set({ projectId: null }).where(eq(tasks.id, bare.id));
});

afterAll(async () => {
  await t.close();
});

test('tagIds keeps the tasks that carry any of the tags', async () => {
  expect(await listed(`tagIds=${tagId}`)).toEqual(['Com boleto']);
  expect(await listed(`tagIds=${tagId},${otherTagId}`)).toEqual(['Com apk', 'Com boleto']);
});

test('clientIds keeps the tasks whose project is of the client; no project, no client', async () => {
  expect(await listed(`clientIds=${clientId}`)).toEqual(['Do cliente A']);
});

test('urgent=true keeps only the urgent tasks, and the counts say so per column', async () => {
  expect(await listed('urgent=true')).toEqual(['Com boleto']);
  expect(await listed('urgent=false')).not.toContain('Com boleto');
  const counts = await ok('GET', `/boards/${boardId}/task-counts?urgent=true&stageKind=open`);
  expect(counts.stages).toEqual([{ stageId: backlogId, count: 1 }]);
});

test('an urgent filter that is neither true nor false is refused', async () => {
  const res = await app.inject({
    method: 'GET',
    url: `/api/v1/tasks?boardId=${boardId}&urgent=sim`,
    headers: { cookie },
  });
  expect(res.statusCode).toBe(400);
});
