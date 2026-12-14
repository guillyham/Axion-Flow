// Bug 2026-12-14 (owner report from production, task 64307): the next task of a chain (Tarefas
// encadeadas) came out with an empty description. `followups.create` always wrote none, so the
// work written on the main task never reached its steps; the board rule "Criar em outro quadro"
// had the same gap until 2026-12-10. A step now carries its main task's description as it stands
// when the step is created, and its inline images become the step's own files, as in a new task.
// `pnpm db:fill-rule-descriptions` fills the steps created empty before the fix (the last tests).
import { attachments, events, taskFollowups, tasks, taskTypes, type Db } from '@rr/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { descriptionWithImage } from '../test/cross-board-fixtures.js';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';
import { fillRuleCreatedDescriptions } from '../maintenance/fill-rule-created-descriptions.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let cookie: string;
let boardId: string;
let projectId: string;
let reviewTypeId: string;
let companyId: string;

async function ok(method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object): Promise<any> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json();
}

/** A main task whose chain has one step, Revisão. */
const chained = (title: string, description?: string) =>
  ok('POST', '/tasks', {
    boardId,
    projectId,
    title,
    ...(description === undefined ? {} : { description }),
    followups: [{ typeId: reviewTypeId }],
  });

/** Creates the main task's first chain step ("Criar"), as the person does; returns the new task. */
async function createFirstStep(mainTaskId: string): Promise<{ id: string; number: number }> {
  const [item] = await db
    .select({ id: taskFollowups.id })
    .from(taskFollowups)
    .where(and(eq(taskFollowups.taskId, mainTaskId), isNull(taskFollowups.createdTaskId)));
  return ok('POST', `/followups/${item!.id}/create`);
}

async function uploadImage(number: number, bytes: string): Promise<{ id: string }> {
  const body = new FormData();
  body.append('file', new Blob([bytes], { type: 'image/png' }), 'tela.png');
  const request = new Request('http://localhost/', { method: 'POST', body });
  const res = await app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${number}/attachments`,
    headers: { cookie, 'content-type': request.headers.get('content-type')! },
    payload: Buffer.from(await request.arrayBuffer()),
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const { admin } = await seedCompany(db);
  cookie = await loginAs(app, admin);
  boardId = (await ok('POST', '/boards', { name: 'Produto' })).id;
  const [review] = await db
    .insert(taskTypes)
    .values({
      companyId: admin.companyId,
      name: 'Revisão',
      shortName: 'REVISÃO',
      isChainable: true,
    })
    .returning();
  reviewTypeId = review!.id;
  companyId = admin.companyId;
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

test('the next task of a chain carries its main task’s description', async () => {
  const main = await chained('Tipo de operação', '<p>Regras do tipo de operação.</p>');

  const step = await createFirstStep(main.id);

  const read = await ok('GET', `/tasks/${step.number}`);
  expect(read.description).toBe('<p>Regras do tipo de operação.</p>');
});

test('it takes the description as the main task has it when the step is created', async () => {
  const main = await chained('Mudou depois', '<p>Primeira versão.</p>');
  await ok('PATCH', `/tasks/${main.number}`, { description: '<p>Versão revisada.</p>' });

  const step = await createFirstStep(main.id);

  const [saved] = await db.select().from(tasks).where(eq(tasks.id, step.id));
  expect(saved!.description).toBe('<p>Versão revisada.</p>');
});

test('its inline images become the step’s own files', async () => {
  const main = await chained('Com imagem');
  const image = await uploadImage(main.number, 'bytes da imagem');
  await ok('PATCH', `/tasks/${main.number}`, { description: descriptionWithImage(image.id) });

  const step = await createFirstStep(main.id);

  const files = await db.select().from(attachments).where(eq(attachments.taskId, step.id));
  expect(files).toHaveLength(1);
  const copy = files[0]!;
  expect(copy.id).not.toBe(image.id);
  expect(copy.fileKey).toBe(
    (await db.select().from(attachments).where(eq(attachments.id, image.id)))[0]!.fileKey,
  );
  const [saved] = await db.select().from(tasks).where(eq(tasks.id, step.id));
  expect(saved!.description).toContain(`data-attachment-id="${copy.id}"`);
  expect(saved!.description).toContain('Ver o print acima.');
});

test('an image deleted from the main task does not stop the step', async () => {
  const main = await chained('Imagem apagada');
  const image = await uploadImage(main.number, 'bytes');
  await ok('PATCH', `/tasks/${main.number}`, { description: descriptionWithImage(image.id) });
  const deleted = await app.inject({
    method: 'DELETE',
    url: `/api/v1/attachments/${image.id}`,
    headers: { cookie },
  });
  expect(deleted.statusCode).toBe(204);

  const step = await createFirstStep(main.id);

  const [saved] = await db.select().from(tasks).where(eq(tasks.id, step.id));
  expect(saved!.description).toContain('Ver o print acima.');
  expect(saved!.description).not.toContain('data-attachment-id');
});

test('a main task without a description makes a step without one', async () => {
  const main = await chained('Sem descrição');

  const step = await createFirstStep(main.id);

  const [saved] = await db.select().from(tasks).where(eq(tasks.id, step.id));
  expect(saved!.description).toBeNull();
});

describe('the repair for steps created empty before the fix', () => {
  /** Since just before each test's tasks, so earlier tests' steps are not counted. */
  let since: Date;
  beforeEach(() => {
    since = new Date(t.clock.now().getTime() - 1);
    t.clock.advance(1_000);
  });

  /** A chain step as the bug left it: created, then its copied description taken away, no event. */
  async function emptyStepOf(title: string, mainDescription: string) {
    const main = await chained(title, mainDescription);
    const step = await createFirstStep(main.id);
    await db.update(tasks).set({ description: null }).where(eq(tasks.id, step.id));
    await db.delete(attachments).where(eq(attachments.taskId, step.id));
    return { main, step };
  }

  const descriptionOf = async (id: string) =>
    (await db.select().from(tasks).where(eq(tasks.id, id)))[0]!.description;

  test('fills a step left empty from its main task, as the system, in its Registro', async () => {
    const { step } = await emptyStepOf('Vazia pelo bug', '<p>O que fazer.</p>');

    const dryRun = await fillRuleCreatedDescriptions(db, companyId, { since, apply: false });
    const report = await fillRuleCreatedDescriptions(db, companyId, { since, apply: true });

    expect(dryRun.found).toEqual([step.number]);
    expect(report).toEqual({ found: [step.number], filled: [step.number], skipped: [] });
    expect(await descriptionOf(step.id)).toBe('<p>O que fazer.</p>');
    const written = await db
      .select()
      .from(events)
      .where(and(eq(events.entityId, step.id), eq(events.type, 'task.updated')))
      .orderBy(asc(events.seq));
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({
      actorType: 'system',
      payload: { before: { description: null }, after: { description: '<p>O que fazer.</p>' } },
    });
  });

  test('leaves alone a step someone has written in since', async () => {
    const { step } = await emptyStepOf('Escrita depois', '<p>Fonte.</p>');
    await ok('PATCH', `/tasks/${step.number}`, { description: '<p>Escrito pelo time.</p>' });

    const report = await fillRuleCreatedDescriptions(db, companyId, { since, apply: true });

    expect(report.found).toEqual([]);
    expect(await descriptionOf(step.id)).toBe('<p>Escrito pelo time.</p>');
  });

  test('never looks at a task linked to a main task without being made as its step', async () => {
    // Imported follow-ups carry their main task but no followup.created: their text came from
    // Runrun.it as it was, so an empty one there is how it was.
    const main = await chained('Importada', '<p>Fonte.</p>');
    const imported = await ok('POST', '/tasks', { boardId, projectId, title: 'Sem evento' });
    await db.update(tasks).set({ mainTaskId: main.id }).where(eq(tasks.id, imported.id));

    const report = await fillRuleCreatedDescriptions(db, companyId, { since, apply: false });

    expect(report.found).toEqual([]);
  });
});
