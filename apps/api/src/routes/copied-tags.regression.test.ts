// Bug 2026-12-14 (owner): a task made from another left the other's tags behind. A clone
// (`POST /tasks/{number}/clone` with `copy.tags`) and the next task of a chain (Tarefas encadeadas,
// `followups.create`) now carry the tags of the task they come from, in the same transaction, with
// the `task.tags_set` event a person setting them writes. Archived tags stay behind: no task may
// be given one anew. ("Criar a partir desta" copies them in the web form, newTaskForm.ts.)
import { events, taskFollowups, taskTypes, type Db } from '@rr/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let cookie: string;
let boardId: string;
let doingId: string;
let projectId: string;
let reviewTypeId: string;
/** Two tags in use and one archived after it was put on the tasks. */
let clienteTag: string;
let prioridadeTag: string;
let antigaTag: string;

async function ok(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  payload?: object,
): Promise<any> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json();
}

/** A task with the three tags, the archived one included; its chain has one step, Revisão. */
async function taggedTask(title: string): Promise<{ id: string; number: number }> {
  const task = await ok('POST', '/tasks', {
    boardId,
    projectId,
    title,
    followups: [{ typeId: reviewTypeId }],
  });
  await ok('PUT', `/tasks/${task.number}/tags`, { tagIds: [clienteTag, prioridadeTag, antigaTag] });
  return task;
}

const tagIdsOf = async (number: number): Promise<string[]> =>
  ((await ok('GET', `/tasks/${number}`)).tags as { id: string }[]).map((tag) => tag.id).sort();

const tagEventsOf = (taskId: string) =>
  db
    .select({ payload: events.payload })
    .from(events)
    .where(and(eq(events.entityId, taskId), eq(events.type, 'task.tags_set')))
    .orderBy(asc(events.seq));

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const { admin } = await seedCompany(db);
  cookie = await loginAs(app, admin);
  const board = await ok('POST', '/boards', { name: 'Produto' });
  boardId = board.id;
  doingId = (await ok('GET', `/boards/${boardId}`)).stages[0].id;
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
  projectId = await createTestProject(db, admin);
  clienteTag = (await ok('POST', '/tags', { name: 'Cliente' })).id;
  prioridadeTag = (await ok('POST', '/tags', { name: 'Prioridade' })).id;
  antigaTag = (await ok('POST', '/tags', { name: 'Antiga' })).id;
});

afterAll(async () => {
  await t.close();
});

/** Archives "Antiga" for one test's copy, after the task was tagged, and restores it after. */
async function withArchivedAntiga(run: () => Promise<void>): Promise<void> {
  await ok('PATCH', `/tags/${antigaTag}`, { isArchived: true });
  try {
    await run();
  } finally {
    await ok('PATCH', `/tags/${antigaTag}`, { isArchived: false });
  }
}

describe('a clone', () => {
  test('asked to copy the tags carries them, leaving out archived ones, with task.tags_set', async () => {
    const original = await taggedTask('Original com tags');

    await withArchivedAntiga(async () => {
      const copy = await ok('POST', `/tasks/${original.number}/clone`, {
        boardId,
        stageId: doingId,
        copy: { tags: true },
      });

      expect(await tagIdsOf(copy.number)).toEqual([clienteTag, prioridadeTag].sort());
      const written = await tagEventsOf(copy.id);
      expect(written).toHaveLength(1);
      expect(written[0]!.payload).toEqual({
        before: [],
        after: [clienteTag, prioridadeTag].sort(),
      });
    });
  });

  test('not asked to copy them comes without tags', async () => {
    const original = await taggedTask('Original, cópia sem tags');

    const copy = await ok('POST', `/tasks/${original.number}/clone`, {
      boardId,
      stageId: doingId,
    });

    expect(await tagIdsOf(copy.number)).toEqual([]);
    expect(await tagEventsOf(copy.id)).toEqual([]);
  });
});

describe('the next task of a chain', () => {
  /** Creates the main task's first chain step ("Criar"), as the person does. */
  async function createFirstStep(mainTaskId: string): Promise<{ id: string; number: number }> {
    const [item] = await db
      .select({ id: taskFollowups.id })
      .from(taskFollowups)
      .where(and(eq(taskFollowups.taskId, mainTaskId), isNull(taskFollowups.createdTaskId)));
    return ok('POST', `/followups/${item!.id}/create`);
  }

  test('carries its main task’s tags, leaving out archived ones, with task.tags_set', async () => {
    const main = await taggedTask('Principal com tags');

    await withArchivedAntiga(async () => {
      const step = await createFirstStep(main.id);

      expect(await tagIdsOf(step.number)).toEqual([clienteTag, prioridadeTag].sort());
      const written = await tagEventsOf(step.id);
      expect(written).toHaveLength(1);
      expect(written[0]!.payload).toEqual({
        before: [],
        after: [clienteTag, prioridadeTag].sort(),
      });
    });
  });

  test('takes the tags as the main task has them when the step is created', async () => {
    const main = await taggedTask('Tags mudaram depois');
    await ok('PUT', `/tasks/${main.number}/tags`, { tagIds: [prioridadeTag] });

    const step = await createFirstStep(main.id);

    expect(await tagIdsOf(step.number)).toEqual([prioridadeTag]);
  });

  test('a main task without tags makes a step without any, and no tag event', async () => {
    const main = await ok('POST', '/tasks', {
      boardId,
      projectId,
      title: 'Sem tags',
      followups: [{ typeId: reviewTypeId }],
    });

    const step = await createFirstStep(main.id);

    expect(await tagIdsOf(step.number)).toEqual([]);
    expect(await tagEventsOf(step.id)).toEqual([]);
  });
});
