// Organizar coluna: POST /stages/:id/organize puts a column's tasks in the order the person chose
// (urgent tasks and task types, first to last), keeping the current order inside each group.
import { events, tasks, type Db } from '@rr/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { executeCommand } from '../commands/bus.js';
import { createBoard, createStage } from '../commands/boards.js';
import {
  actorFor,
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let outsider: TestUser;
const cookies = new Map<string, string>();
let boardId: string;
let stageId: string;
let reviewTypeId: string;
let webTypeId: string;
let testTypeId: string;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;

type Reply = { status: number; body: any };

async function post(who: TestUser, path: string, payload: unknown): Promise<Reply> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie: cookies.get(who.id)! },
    payload: payload as object,
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function newTask(title: string, typeId: string | null, isUrgent = false): Promise<number> {
  const res = await post(admin, '/tasks', { boardId, projectId, title, typeId, isUrgent });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const moved = await post(admin, `/tasks/${res.body.number}/move`, { stageId });
  expect(moved.status, JSON.stringify(moved.body)).toBe(200);
  return res.body.number;
}

/** The titles of the column's tasks, top to bottom. */
async function columnTitles(): Promise<string[]> {
  const rows = await db
    .select({ title: tasks.title })
    .from(tasks)
    .where(eq(tasks.stageId, stageId))
    .orderBy(asc(tasks.position));
  return rows.map((row) => row.title);
}

async function emptyColumn(): Promise<void> {
  await db.delete(tasks).where(eq(tasks.stageId, stageId));
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const seeded = await seedCompany(db);
  admin = seeded.admin;
  projectId = await createTestProject(db, admin);
  outsider = await createTestUser(db, admin, { name: 'Fora do Quadro' });
  for (const user of [admin, outsider]) cookies.set(user.id, await loginAs(app, user));

  const run = async (def: any, input: unknown) =>
    (await executeCommand(db, { actor: actorFor(admin), now: new Date() }, def, input))
      .result as any;
  boardId = (await run(createBoard, { name: 'Produto' })).board.id;
  stageId = (await run(createStage, { boardId, name: 'Trabalhando', timeBehaviour: 'counting' }))
    .id;
  const type = async (name: string) => (await post(admin, '/task-types', { name })).body.id;
  reviewTypeId = await type('Revisar o código');
  webTypeId = await type('Implementação Web');
  testTypeId = await type('Teste');
});

afterAll(async () => {
  await t?.close();
});

beforeEach(emptyColumn);

describe('POST /stages/:id/organize', () => {
  test('puts urgent tasks first, then each type in the chosen order, the rest last', async () => {
    await newTask('teste 1', testTypeId);
    await newTask('sem tipo', null);
    await newTask('web 1', webTypeId);
    await newTask('revisão 1', reviewTypeId);
    await newTask('teste urgente', testTypeId, true);
    await newTask('web 2', webTypeId);

    const res = await post(admin, `/stages/${stageId}/organize`, {
      order: ['urgent', reviewTypeId, webTypeId, testTypeId],
    });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await columnTitles()).toEqual([
      'teste urgente',
      'revisão 1',
      'web 1',
      'web 2',
      'teste 1',
      'sem tipo',
    ]);
  });

  test('each task that changed place gets its task.moved event; the others get none', async () => {
    const review = await newTask('revisão', reviewTypeId);
    const web = await newTask('web', webTypeId);
    const idOf = async (number: number) =>
      (await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.number, number)))[0]!.id;
    const [reviewId, webId] = [await idOf(review), await idOf(web)];

    const res = await post(admin, `/stages/${stageId}/organize`, {
      order: [webTypeId, reviewTypeId],
    });

    expect(res.body).toEqual({ moved: 1 });
    const movesOf = async (taskId: string) =>
      db
        .select({ entityId: events.entityId })
        .from(events)
        .where(and(eq(events.type, 'task.moved'), inArray(events.entityId, [taskId])));
    // The web task went up: moved into the column, then organized. The review task stayed.
    expect(await movesOf(webId)).toHaveLength(2);
    expect(await movesOf(reviewId)).toHaveLength(1);
  });

  test('a column already in order changes nothing', async () => {
    await newTask('revisão', reviewTypeId);
    await newTask('web', webTypeId);

    const res = await post(admin, `/stages/${stageId}/organize`, {
      order: [reviewTypeId, webTypeId],
    });

    expect(res.body).toEqual({ moved: 0 });
    expect(await columnTitles()).toEqual(['revisão', 'web']);
  });

  test('someone who does not see the board gets 404', async () => {
    const res = await post(outsider, `/stages/${stageId}/organize`, { order: ['urgent'] });

    expect(res.status).toBe(404);
  });

  test('the same entry twice is refused', async () => {
    const res = await post(admin, `/stages/${stageId}/organize`, {
      order: [webTypeId, webTypeId],
    });

    expect(res.status).toBe(400);
  });
});
