// Organizar coluna, "Automático" (owner request 2026-12-09): Organizar saves the board's order on
// the server and, with the switch on, every task that enters the column goes to its place in that
// order (right above the first card that comes later in it) instead of the bottom.
import { events, tasks, type Db } from '@rr/db';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { executeCommand } from '../commands/bus.js';
import { createBoard, createStage } from '../commands/boards.js';
import {
  actorFor,
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let cookie: string;
let boardId: string;
let backlogId: string;
let stageId: string;
let reviewTypeId: string;
let webTypeId: string;
let testTypeId: string;
let projectId: string;

type Reply = { status: number; body: any };

async function call(method: 'GET' | 'POST', path: string, payload?: unknown): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

/** A new task in the Backlog. */
async function backlogTask(title: string, typeId: string | null, isUrgent = false) {
  const res = await call('POST', '/tasks', { boardId, projectId, title, typeId, isUrgent });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.number as number;
}

async function moveIn(number: number, place: { after?: number; before?: number } = {}) {
  const res = await call('POST', `/tasks/${number}/move`, { stageId, ...place });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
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

async function organize(order: string[], isOrganizedAutomatically?: boolean) {
  const res = await call('POST', `/stages/${stageId}/organize`, {
    order,
    ...(isOrganizedAutomatically === undefined ? {} : { isOrganizedAutomatically }),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

async function boardEvents(type: string) {
  return db
    .select({ payload: events.payload })
    .from(events)
    .where(and(eq(events.type, type), eq(events.entityId, boardId)))
    .orderBy(asc(events.seq));
}

/** A column holding "urgente", "revisão", "web 1", "teste", organized by hand, then automatic. */
async function automaticColumn(): Promise<void> {
  for (const [title, typeId, isUrgent] of [
    ['teste', testTypeId, false],
    ['web 1', webTypeId, false],
    ['revisão', reviewTypeId, false],
    ['urgente', testTypeId, true],
  ] as const) {
    await moveIn(await backlogTask(title, typeId, isUrgent));
  }
  await organize(['urgent', reviewTypeId, webTypeId, testTypeId], true);
  expect(await columnTitles()).toEqual(['urgente', 'revisão', 'web 1', 'teste']);
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  admin = (await seedCompany(db)).admin;
  projectId = await createTestProject(db, admin);
  cookie = await loginAs(app, admin);
  const type = async (name: string) => (await call('POST', '/task-types', { name })).body.id;
  reviewTypeId = await type('Revisar o código');
  webTypeId = await type('Implementação Web');
  testTypeId = await type('Teste');
});

afterAll(async () => {
  await t?.close();
});

// Each test gets a board of its own, so the order and the switch start unset.
beforeEach(async () => {
  const run = async (def: any, input: unknown) =>
    (await executeCommand(db, { actor: actorFor(admin), now: new Date() }, def, input))
      .result as any;
  const created = await run(createBoard, { name: 'Produto' });
  boardId = created.board.id;
  backlogId = created.stages[0].id;
  stageId = (await run(createStage, { boardId, name: 'Trabalhando', timeBehaviour: 'counting' }))
    .id;
});

describe('Organizar saves the board order and the switch', () => {
  test('the board shows the saved order and which column is automatic', async () => {
    await organize(['urgent', webTypeId], true);

    const board = (await call('GET', `/boards/${boardId}`)).body;
    expect(board.organizeOrder).toEqual(['urgent', webTypeId]);
    const automatic = board.stages.filter((stage: any) => stage.isOrganizedAutomatically);
    expect(automatic.map((stage: any) => stage.id)).toEqual([stageId]);
  });

  test('a board nobody organized has an empty order and no automatic column', async () => {
    const board = (await call('GET', `/boards/${boardId}`)).body;

    expect(board.organizeOrder).toEqual([]);
    expect(board.stages.every((stage: any) => stage.isOrganizedAutomatically === false)).toBe(true);
  });

  test('each change is in the board history once; the same order again writes nothing', async () => {
    await organize(['urgent', webTypeId], true);
    await organize(['urgent', webTypeId], true);
    await organize([webTypeId]);

    expect((await boardEvents('board.organize_order_set')).map((row) => row.payload)).toEqual([
      { before: [], after: ['urgent', webTypeId] },
      { before: ['urgent', webTypeId], after: [webTypeId] },
    ]);
    // The switch left out kept the column automatic: one change only.
    expect((await boardEvents('board.stage_updated')).map((row) => row.payload)).toEqual([
      {
        stageId,
        before: { isOrganizedAutomatically: false },
        after: { isOrganizedAutomatically: true },
      },
    ]);
  });
});

describe('a task entering an automatic column', () => {
  test('moved in, it goes to the bottom of its own group, whatever drop spot it was given', async () => {
    await automaticColumn();
    await moveIn(await backlogTask('web 2', webTypeId));

    expect(await columnTitles()).toEqual(['urgente', 'revisão', 'web 1', 'web 2', 'teste']);
  });

  test('a drop spot at the top of the column is ignored', async () => {
    await automaticColumn();
    const [top] = await db
      .select({ number: tasks.number })
      .from(tasks)
      .where(eq(tasks.stageId, stageId))
      .orderBy(asc(tasks.position))
      .limit(1);

    await moveIn(await backlogTask('teste 2', testTypeId), { before: top!.number });

    expect(await columnTitles()).toEqual(['urgente', 'revisão', 'web 1', 'teste', 'teste 2']);
  });

  test('an urgent task goes under the other urgent ones, above every type', async () => {
    await automaticColumn();

    await moveIn(await backlogTask('urgente 2', webTypeId, true));

    expect(await columnTitles()).toEqual(['urgente', 'urgente 2', 'revisão', 'web 1', 'teste']);
  });

  test('a task matching nothing in the order goes last', async () => {
    await automaticColumn();

    await moveIn(await backlogTask('sem tipo', null));

    expect(await columnTitles()).toEqual(['urgente', 'revisão', 'web 1', 'teste', 'sem tipo']);
  });

  test('created straight in the column, it lands in its place too', async () => {
    await automaticColumn();

    const res = await call('POST', '/tasks', {
      boardId,
      stageId,
      projectId,
      title: 'revisão 2',
      typeId: reviewTypeId,
    });

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await columnTitles()).toEqual(['urgente', 'revisão', 'revisão 2', 'web 1', 'teste']);
  });

  test('a clone into the column lands in its place', async () => {
    await automaticColumn();
    const original = await backlogTask('web original', webTypeId);

    const res = await call('POST', `/tasks/${original}/clone`, {
      boardId,
      stageId,
      title: 'web clone',
    });

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await columnTitles()).toEqual(['urgente', 'revisão', 'web 1', 'web clone', 'teste']);
  });

  test('moved inside the column, a task stays where it was dropped', async () => {
    await automaticColumn();
    const [teste] = await db
      .select({ number: tasks.number })
      .from(tasks)
      .where(and(eq(tasks.stageId, stageId), eq(tasks.title, 'teste')));
    const [urgente] = await db
      .select({ number: tasks.number })
      .from(tasks)
      .where(and(eq(tasks.stageId, stageId), eq(tasks.title, 'urgente')));

    await moveIn(teste!.number, { before: urgente!.number });

    expect(await columnTitles()).toEqual(['teste', 'urgente', 'revisão', 'web 1']);
  });

  test('only the entering task moves: a column out of order stays as it is around it', async () => {
    await automaticColumn();
    const [teste] = await db
      .select({ number: tasks.number })
      .from(tasks)
      .where(and(eq(tasks.stageId, stageId), eq(tasks.title, 'teste')));
    const [urgente] = await db
      .select({ number: tasks.number })
      .from(tasks)
      .where(and(eq(tasks.stageId, stageId), eq(tasks.title, 'urgente')));
    await moveIn(teste!.number, { before: urgente!.number });

    // "web 2" goes above the first card that comes later than web: "teste", now on top.
    await moveIn(await backlogTask('web 2', webTypeId));

    expect(await columnTitles()).toEqual(['web 2', 'teste', 'urgente', 'revisão', 'web 1']);
  });

  test('with the switch off, an entering task goes to the bottom as before', async () => {
    await automaticColumn();
    await organize(['urgent', reviewTypeId, webTypeId, testTypeId], false);

    await moveIn(await backlogTask('urgente 2', webTypeId, true));

    expect(await columnTitles()).toEqual(['urgente', 'revisão', 'web 1', 'teste', 'urgente 2']);
  });

  test('the Backlog, not automatic, keeps putting new tasks at the bottom', async () => {
    await automaticColumn();
    await backlogTask('revisão backlog', reviewTypeId);
    await backlogTask('urgente backlog', webTypeId, true);

    const rows = await db
      .select({ title: tasks.title })
      .from(tasks)
      .where(eq(tasks.stageId, backlogId))
      .orderBy(asc(tasks.position));
    expect(rows.map((row) => row.title)).toEqual(['revisão backlog', 'urgente backlog']);
  });
});

test('a board made by copying another keeps its automatic columns and its order', async () => {
  await organize(['urgent', webTypeId], true);

  const res = await call('POST', '/boards', {
    name: 'Sprint 2',
    copyAutomationsFromBoardId: boardId,
  });

  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const copy = (await call('GET', `/boards/${res.body.id}`)).body;
  expect(copy.organizeOrder).toEqual(['urgent', webTypeId]);
  const automatic = copy.stages.filter((stage: any) => stage.isOrganizedAutomatically);
  expect(automatic.map((stage: any) => stage.name)).toEqual(['Trabalhando']);
});
