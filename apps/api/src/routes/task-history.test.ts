// The chain's history, Registro's tree view: `GET /tasks/:number/history?chain=true` merges the
// events of every chain task the reader can see, oldest first, each tagged with its task (spec
// §21, §22). A read: it writes nothing.
import { events, taskTypes, type Db } from '@rr/db';
import { count } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
} from '../test/helpers.js';
import type { TestApp, TestUser } from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let member: TestUser;
let outsider: TestUser;
const cookies = {} as Record<'admin' | 'member' | 'outsider', string>;
type Who = keyof typeof cookies;
let sprint10: any;
let sprint11: any;
let hidden: any;
let projectId: string;
let revisaoType: string;
let testeType: string;

type Reply = { status: number; body: any };

async function call(who: Who, method: 'GET' | 'POST', path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() } as Reply;
}

async function ok(who: Who, method: 'POST', path: string, payload?: object): Promise<any> {
  const res = await call(who, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function historyOf(who: Who, number: number, query = '?chain=true'): Promise<any> {
  const res = await call(who, 'GET', `/tasks/${number}/history${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** A board with a Backlog (made with it) and an "Entregue" done stage, the member on it. */
async function boardWithDoneStage(name: string, withMember = true): Promise<any> {
  const board = await ok('admin', 'POST', '/boards', { name });
  if (withMember) await ok('admin', 'POST', `/boards/${board.id}/members`, { userId: member.id });
  const done = await ok('admin', 'POST', `/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  return { ...board, backlogId: board.stages[0].id, doneId: done.id };
}

async function moveToBoard(number: number, board: any): Promise<void> {
  const result = await ok('admin', 'POST', '/tasks/bulk', {
    numbers: [number],
    action: { kind: 'move', boardId: board.id, stageId: board.backlogId },
  });
  expect(result.refused ?? [], JSON.stringify(result)).toEqual([]);
}

async function eventCount(): Promise<number> {
  const [row] = await db.select({ rows: count() }).from(events);
  return row!.rows;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Fábio de Fora' });
  for (const [who, user] of Object.entries({ admin, member, outsider })) {
    cookies[who as Who] = await loginAs(app, user);
  }
  sprint10 = await boardWithDoneStage('Sprint 10');
  sprint11 = await boardWithDoneStage('Sprint 11');
  hidden = await boardWithDoneStage('Diretoria', false);
  const types = await db
    .insert(taskTypes)
    .values([
      { companyId: admin.companyId, name: 'Revisão', shortName: 'REV', isChainable: true },
      { companyId: admin.companyId, name: 'Teste', shortName: 'TST', isChainable: true },
    ])
    .returning();
  revisaoType = types[0]!.id;
  testeType = types[1]!.id;
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

describe('GET /tasks/:number/history', () => {
  test('without chain, it is the task alone, oldest first, each entry tagged with its task', async () => {
    const task = await ok('admin', 'POST', '/tasks', {
      boardId: sprint10.id,
      projectId,
      title: 'Sozinha',
      assigneeIds: [member.id],
    });
    t.clock.advance(1000);
    await ok('member', 'POST', `/tasks/${task.number}/move`, { stageId: sprint10.doneId });

    const history = await historyOf('member', task.number, '');

    expect(history.mainNumber).toBe(task.number);
    expect(history.tasks).toEqual([
      {
        number: task.number,
        title: 'Sozinha',
        parentNumber: null,
        isDone: true,
      },
    ]);
    expect(history.pending).toEqual([]);
    expect(history.items.map((entry: any) => [entry.taskNumber, entry.type])).toEqual([
      [task.number, 'task.created'],
      [task.number, 'task.assigned'],
      [task.number, 'task.moved'],
    ]);
    expect(history.items[2].actor).toEqual({ id: member.id, name: 'Márcio Membro' });
  });

  test('names the stages and boards the moves went through, with what kind of stage each is', async () => {
    const task = await ok('admin', 'POST', '/tasks', {
      boardId: sprint10.id,
      projectId,
      title: 'Etapas',
    });
    await ok('admin', 'POST', `/tasks/${task.number}/move`, { stageId: sprint10.doneId });

    const history = await historyOf('member', task.number);

    expect(history.stages).toEqual(
      expect.arrayContaining([
        {
          id: sprint10.backlogId,
          name: 'Backlog',
          timeBehaviour: expect.any(String),
          isAborted: false,
        },
        { id: sprint10.doneId, name: 'Entregue', timeBehaviour: 'done', isAborted: false },
      ]),
    );
    expect(history.boards).toEqual([{ id: sprint10.id, name: 'Sprint 10' }]);
  });

  test('draws the redelivery: delivered, follow-up created, reopened, moved to another board, delivered again', async () => {
    const main = await ok('admin', 'POST', '/tasks', {
      boardId: sprint10.id,
      projectId,
      title: 'Página de preços',
      followups: [{ typeId: revisaoType }, { typeId: testeType }],
    });
    t.clock.advance(1000);
    const delivered = await ok('admin', 'POST', `/tasks/${main.number}/move`, {
      stageId: sprint10.doneId,
    });
    t.clock.advance(1000);
    const followup = await ok('admin', 'POST', `/followups/${delivered.nextFollowup.id}/create`);
    t.clock.advance(1000);
    await ok('admin', 'POST', `/tasks/${main.number}/move`, { stageId: sprint10.backlogId });
    t.clock.advance(1000);
    await moveToBoard(main.number, sprint11);
    t.clock.advance(1000);
    const again = await ok('admin', 'POST', `/tasks/${main.number}/move`, {
      stageId: sprint11.doneId,
    });

    const fromMain = await historyOf('member', main.number);
    const fromFollowup = await historyOf('member', followup.number);

    // The second delivery offers a new round of the chain (spec §22): Revisão again.
    expect(again.nextFollowup.title).toBe(`[REV] ${main.number} - Página de preços`);
    expect(fromFollowup).toEqual(fromMain);
    expect(fromMain.mainNumber).toBe(main.number);
    expect(fromMain.tasks).toEqual([
      { number: main.number, title: 'Página de preços', parentNumber: null, isDone: true },
      {
        number: followup.number,
        title: `[REV] ${main.number} - Página de preços`,
        parentNumber: main.number,
        isDone: false,
      },
    ]);
    // Offered now: round 1's Teste, from the follow-up (once delivered), and round 2's Revisão,
    // from the main task's second delivery.
    expect(fromMain.pending).toEqual([
      {
        id: expect.any(String),
        title: `[TST] ${main.number} - Página de preços`,
        typeName: 'Teste',
        parentNumber: followup.number,
      },
      {
        id: again.nextFollowup.id,
        title: `[REV] ${main.number} - Página de preços`,
        typeName: 'Revisão',
        parentNumber: main.number,
      },
    ]);
    const moves = fromMain.items
      .filter((entry: any) => entry.type === 'task.moved' || entry.type === 'task.created')
      .map((entry: any) => [entry.taskNumber, entry.type, entry.data.toStageId ?? null]);
    expect(moves).toEqual([
      [main.number, 'task.created', null],
      [main.number, 'task.moved', sprint10.doneId],
      [followup.number, 'task.created', null],
      [main.number, 'task.moved', sprint10.backlogId],
      [main.number, 'task.moved', sprint11.backlogId],
      [main.number, 'task.moved', sprint11.doneId],
    ]);
    const boardMove = fromMain.items.find(
      (entry: any) => entry.type === 'task.moved' && entry.data.toBoardId === sprint11.id,
    );
    expect(boardMove.data.fromBoardId).toBe(sprint10.id);
    expect(fromMain.boards).toEqual(
      expect.arrayContaining([
        { id: sprint10.id, name: 'Sprint 10' },
        { id: sprint11.id, name: 'Sprint 11' },
      ]),
    );
  });

  test('a second round’s follow-up branches from the main task, after the first round', async () => {
    const main = await ok('admin', 'POST', '/tasks', {
      boardId: sprint10.id,
      projectId,
      title: 'Duas rodadas',
      followups: [{ typeId: revisaoType }],
    });
    const first = await ok('admin', 'POST', `/tasks/${main.number}/move`, {
      stageId: sprint10.doneId,
    });
    const round1 = await ok('admin', 'POST', `/followups/${first.nextFollowup.id}/create`);
    await ok('admin', 'POST', `/tasks/${main.number}/move`, { stageId: sprint10.backlogId });
    const second = await ok('admin', 'POST', `/tasks/${main.number}/move`, {
      stageId: sprint10.doneId,
    });
    const round2 = await ok('admin', 'POST', `/followups/${second.nextFollowup.id}/create`);

    const history = await historyOf('member', round2.number);

    expect(history.tasks.map((task: any) => [task.number, task.parentNumber])).toEqual([
      [main.number, null],
      [round1.number, main.number],
      [round2.number, main.number],
    ]);
    expect(history.pending).toEqual([]);
  });

  test('offers the first follow-up still to be created, from the delivered task', async () => {
    const main = await ok('admin', 'POST', '/tasks', {
      boardId: sprint10.id,
      projectId,
      title: 'Esperando revisão',
      followups: [{ typeId: revisaoType }],
    });
    await ok('admin', 'POST', `/tasks/${main.number}/move`, { stageId: sprint10.doneId });

    const history = await historyOf('member', main.number);

    expect(history.pending).toEqual([
      {
        id: expect.any(String),
        title: `[REV] ${main.number} - Esperando revisão`,
        typeName: 'Revisão',
        parentNumber: main.number,
      },
    ]);
  });

  test('leaves out a follow-up the reader cannot see, and its events', async () => {
    const main = await ok('admin', 'POST', '/tasks', {
      boardId: sprint10.id,
      projectId,
      title: 'Com segredo',
      followups: [{ typeId: revisaoType }],
    });
    const delivered = await ok('admin', 'POST', `/tasks/${main.number}/move`, {
      stageId: sprint10.doneId,
    });
    const followup = await ok('admin', 'POST', `/followups/${delivered.nextFollowup.id}/create`);
    await moveToBoard(followup.number, hidden);

    const seenByMember = await historyOf('member', main.number);
    const seenByAdmin = await historyOf('admin', main.number);

    expect(seenByMember.tasks.map((task: any) => task.number)).toEqual([main.number]);
    expect(seenByMember.items.map((entry: any) => entry.taskNumber)).not.toContain(followup.number);
    expect(seenByMember.pending).toEqual([]);
    expect(seenByMember.boards).not.toContainEqual(expect.objectContaining({ id: hidden.id }));
    expect(seenByAdmin.tasks.map((task: any) => task.number)).toEqual([
      main.number,
      followup.number,
    ]);
  });

  test('keeps the kind of a stage on a board the reader cannot see, but not its name', async () => {
    const task = await ok('admin', 'POST', '/tasks', {
      boardId: hidden.id,
      projectId,
      title: 'Mudou',
    });
    await ok('admin', 'POST', `/tasks/${task.number}/move`, { stageId: hidden.doneId });
    await ok('admin', 'POST', `/tasks/${task.number}/move`, { stageId: hidden.backlogId });
    await moveToBoard(task.number, sprint10);

    const history = await historyOf('member', task.number);

    expect(history.stages).toContainEqual({
      id: hidden.doneId,
      name: null,
      timeBehaviour: 'done',
      isAborted: false,
    });
    expect(history.boards).toEqual([{ id: sprint10.id, name: 'Sprint 10' }]);
  });

  test('answers 404 for a task the reader cannot see', async () => {
    const task = await ok('admin', 'POST', '/tasks', {
      boardId: sprint10.id,
      projectId,
      title: 'Fechada',
    });

    expect((await call('outsider', 'GET', `/tasks/${task.number}/history`)).status).toBe(404);
  });

  test('writes no event', async () => {
    const task = await ok('admin', 'POST', '/tasks', {
      boardId: sprint10.id,
      projectId,
      title: 'Lida',
    });
    const before = await eventCount();

    await historyOf('member', task.number);

    expect(await eventCount()).toBe(before);
  });

  test('is in the API document', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/tasks/{number}/history'] ?? {})).toEqual(['get']);
  });
});
