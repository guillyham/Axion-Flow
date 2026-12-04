// Semantic candidates are untrusted hints: current central visibility governs every response.
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  buildTestApp,
  seedCompany,
  loginAs,
  actorFor,
  createTestProject,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';
import { createFullTextSignal } from './full-text-signal.js';
import { createHybridSignal } from './hybrid-signal.js';
import { parseSearchQuery } from '@rr/shared';
import type { MeaningCandidate } from './meaning-signal.js';
let t: TestApp, admin: TestUser, member: TestUser, cookie: string;
/** Every task belongs to a project; the fixture's tasks all go into this one. */
let projectId: string;
beforeEach(async () => {
  t = await buildTestApp();
  ({ admin, member } = await seedCompany(t.db));
  projectId = await createTestProject(t.db, admin);
  cookie = await loginAs(t.app, admin);
});
afterEach(async () => t.close());
async function write(method: 'POST' | 'DELETE', path: string, payload?: object) {
  const isNewTask = method === 'POST' && path === '/tasks';
  const response = await t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    payload: isNewTask ? { projectId, ...payload } : payload,
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.body ? response.json() : null;
}
async function fixture() {
  const open = await write('POST', '/boards', {
    name: 'Público da equipe',
    memberIds: [member.id],
  });
  const hidden = await write('POST', '/boards', { name: 'Sigiloso' });
  const task = await write('POST', '/tasks', {
    boardId: open.id,
    title: 'Autenticação federada',
    description: 'Identidade corporativa sem outra senha',
  });
  const secret = await write('POST', '/tasks', {
    boardId: hidden.id,
    title: 'SEGREDO',
    description: 'SEGREDO',
  });
  const unrelated = await write('POST', '/tasks', { boardId: open.id, title: 'Outra tarefa' });
  return { open, hidden, task, secret, unrelated };
}
test('RRF finds a semantic-only task, groups its best chunk and hides inaccessible candidates', async () => {
  const f = await fixture();
  const candidates: MeaningCandidate[] = [
    { taskId: f.secret.id, content: 'SEGREDO', distance: 0 },
    { taskId: f.task.id, content: 'Pior trecho', distance: 0.2 },
    { taskId: f.task.id, content: 'Identidade corporativa sem outra senha', distance: 0.1 },
  ];
  const signal = createHybridSignal(t.db, {
    candidates: async () => candidates,
    closeness: async () => [],
  });
  const result = await signal.search(actorFor(member), parseSearchQuery('entrar sem credenciais'), {
    limit: 20,
  });
  expect(result.items.map((row) => row.number)).toEqual([f.task.number]);
  expect(result.items[0]?.excerpt?.text).toContain('Identidade');
  expect(JSON.stringify(result)).not.toContain('SEGREDO');
});
test('revocation during inference and deletion with a lagging queue hide excerpts and cursor counts immediately', async () => {
  const f = await fixture();
  const extra = await write('POST', '/tasks', {
    boardId: f.open.id,
    title: 'Outro acesso federada',
  });
  let readFinished!: () => void;
  const readReady = new Promise<void>((resolve) => {
    readFinished = resolve;
  });
  const base = createFullTextSignal(t.db);
  const signal = createHybridSignal(
    t.db,
    {
      candidates: async () => {
        await readReady;
        await write('DELETE', `/boards/${f.open.id}/members/${member.id}`);
        return [
          { taskId: f.task.id, content: 'Revoked text', distance: 0 },
          { taskId: extra.id, content: 'Also revoked', distance: 0 },
        ];
      },
      closeness: async () => [],
    },
    {
      text: {
        name: 'controlled text',
        async search(...args) {
          const result = await base.search(...args);
          readFinished();
          return result;
        },
      },
    },
  );
  const result = await signal.search(actorFor(member), parseSearchQuery('federada'), { limit: 1 });
  expect(result).toEqual({ items: [], nextCursor: null });
  const deleted = createHybridSignal(t.db, {
    candidates: async () => [{ taskId: f.task.id, content: 'Deleted text', distance: 0 }],
    closeness: async () => [],
  });
  await write('DELETE', `/tasks/${f.task.number}`);
  expect(await deleted.search(actorFor(admin), parseSearchQuery('deleted'), { limit: 20 })).toEqual(
    { items: [], nextCursor: null },
  );
});
test('exact title phrases and task numbers win; cursors are bounded and tied to actor/query', async () => {
  const f = await fixture();
  const signal = createHybridSignal(t.db, {
    candidates: async () => [
      { taskId: f.unrelated.id, content: 'Identidade corporativa', distance: 0 },
    ],
    closeness: async () => [],
  });
  const actor = actorFor(member);
  const first = await signal.search(actor, parseSearchQuery('Autenticação federada'), { limit: 1 });
  expect(first.items[0]?.number).toBe(f.task.number);
  expect(first.nextCursor).not.toBeNull();
  const second = await signal.search(actor, parseSearchQuery('Autenticação federada'), {
    limit: 1,
    cursor: first.nextCursor!,
  });
  expect(second.items[0]?.number).toBe(f.unrelated.number);
  await expect(
    signal.search(actor, parseSearchQuery('different'), { limit: 1, cursor: first.nextCursor! }),
  ).rejects.toMatchObject({ status: 400 });
  expect(
    (await signal.search(actor, parseSearchQuery(`#${f.task.number}`), { limit: 1 })).items[0]
      ?.matchedIn,
  ).toBe('number');
});
test('inference failure falls back to text without sending description text anywhere', async () => {
  const f = await fixture();
  let errors = 0;
  const signal = createHybridSignal(
    t.db,
    {
      candidates: async () => {
        throw new Error('offline fixture');
      },
      closeness: async () => [],
    },
    { onError: () => errors++ },
  );
  const result = await signal.search(actorFor(member), parseSearchQuery('federada'), { limit: 20 });
  expect(result.items[0]?.number).toBe(f.task.number);
  expect(errors).toBe(1);
});

test('sentence closeness comes from the model, and a model failure leaves quotes to the words', async () => {
  let failures = 0;
  const working = createHybridSignal(t.db, {
    candidates: async () => [],
    closeness: async (_query, passages) => passages.map((_, index) => index / 10),
  });
  expect(await working.sentenceCloseness!('por que?', ['a', 'b'])).toEqual([0, 0.1]);
  const failing = createHybridSignal(
    t.db,
    {
      candidates: async () => [],
      closeness: async () => {
        throw new Error('model unavailable');
      },
    },
    { onError: () => (failures += 1) },
  );
  expect(await failing.sentenceCloseness!('por que?', ['a'])).toEqual([]);
  expect(failures).toBe(1);
});
