// Regression (owner, 2026-12-15): searching "64290" listed the task, then its test task, then six
// that had nothing to do with it: their texts held 164290 or a registration number with those
// digits in the middle. A number was looked for as any text is, anywhere inside a word. A number
// typed is now found where a number starts with it.
import type { Actor } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  actorFor,
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';
import { TEXT_INDEX_VERSION } from './embedding.js';
import { fakeEmbedder } from './fake-embedder.js';
import { searchDatabase } from './index-store.js';
import { tasksWithMatchingComments } from './indexed-passages.js';
import { indexPendingBatch } from './indexer.js';
import { enqueueReindex } from './reindex.js';

let t: TestApp;
let app: FastifyInstance;
let cookie: string;
let projectId: string;
let boardId: string;
let actor: Actor;

async function newTask(title: string, description = ''): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/tasks',
    headers: { cookie },
    payload: { boardId, projectId, title, description },
  });
  expect(response.statusCode, response.body).toBe(201);
  return title;
}

async function foundTitles(query: string): Promise<string[]> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/v1/search?q=${encodeURIComponent(query)}`,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json().tasks.map((task: { title: string }) => task.title);
}

beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  const { admin } = await seedCompany(t.db);
  actor = actorFor(admin);
  projectId = await createTestProject(t.db, admin);
  cookie = await loginAs(app, admin);
  const board = await app.inject({
    method: 'POST',
    url: '/api/v1/boards',
    headers: { cookie },
    payload: { name: 'Números' },
  });
  boardId = board.json().id;

  await newTask('[TESTE] 64290 - Melhoria na geração de notas');
  await newTask('Boleto vencido', '<p>Veja também a tarefa #64290, do mês passado.</p>');
  await newTask('Nota com zeros à esquerda', '<p>NF 000064290 recusada.</p>');
  await newTask('Atendimento 164290 (Comércio Exemplo)');
  await newTask('Relatório de resultado', '<p>Atendimento 164290.</p>');
  await newTask('Consulta de viabilidade', '<p>Inscrição 78716664290263.</p>');
});

afterAll(async () => {
  await t?.close();
});

test('a number finds the tasks that hold it as a number, not inside a longer one', async () => {
  const found = await foundTitles('64290');

  expect(found[0]).toBe('[TESTE] 64290 - Melhoria na geração de notas');
  expect([...found].sort()).toEqual([
    'Boleto vencido',
    'Nota com zeros à esquerda',
    '[TESTE] 64290 - Melhoria na geração de notas',
  ]);
});

test('a number still being typed finds the ones that start with it', async () => {
  expect(await foundTitles('6429')).toContain('[TESTE] 64290 - Melhoria na geração de notas');
  expect(await foundTitles('787166')).toEqual(['Consulta de viabilidade']);
});

test('the same holds for a number among other words', async () => {
  expect(await foundTitles('atendimento 64290')).toEqual([]);
  expect(await foundTitles('atendimento 164290')).toEqual([
    'Atendimento 164290 (Comércio Exemplo)',
    'Relatório de resultado',
  ]);
});

test('Perguntar reads numbers in comments the same way', async () => {
  const commented = async (title: string, body: string): Promise<number> => {
    const post = (path: string, payload: object) =>
      app.inject({ method: 'POST', url: `/api/v1${path}`, headers: { cookie }, payload });
    const task = (await post('/tasks', { boardId, projectId, title })).json();
    const comment = await post(`/tasks/${task.number}/comments`, { body });
    expect(comment.statusCode, comment.body).toBe(201);
    return task.number;
  };
  const citesTheNumber = await commented('Comentário um', '<p>Igual à 64290.</p>');
  await commented('Comentário dois', '<p>Atendimento 164290.</p>');
  const store = searchDatabase(t.db);
  await enqueueReindex(store, TEXT_INDEX_VERSION);
  while (await indexPendingBatch(store, fakeEmbedder())) {}

  expect(await tasksWithMatchingComments(t.db, actor, ['64290'])).toEqual([citesTheNumber]);
});
