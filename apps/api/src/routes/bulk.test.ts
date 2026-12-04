// Delivery 1, task A7: bulk task actions (spec §27), the selection bar's one request. The server
// applies the action task by task, each through the same command as the single action, and
// answers which tasks changed and which were refused, and why. A task the actor cannot see is
// refused exactly like one that does not exist.
import { events, tasks, taskTypes, type Db } from '@rr/db';
import { type StoredEvent } from '@rr/shared';
import { and, asc, count, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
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
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let member: TestUser;
let colleague: TestUser;
let helper: TestUser;
let guest: TestUser;
const cookies = {} as Record<'admin' | 'member' | 'guest', string>;
type Who = keyof typeof cookies;

let board: any;
let doingId: string;
let doneId: string;
let otherBoard: any;
let otherStageId: string;
let privateBoard: any;
/** Every task belongs to a project: new tasks start in this one... */
let startingProjectId: string;
/** ...so that setProject has another one to move them to. */
let projectId: string;
let devType: string;
let revisaoType: string;

type Reply = { status: number; body: any };

async function call(who: Who, method: 'GET' | 'POST', path: string, payload?: unknown) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() } as Reply;
}

async function bulk(numbers: number[], action: object, who: Who = 'member'): Promise<Reply> {
  return call(who, 'POST', '/tasks/bulk', { numbers, action });
}

async function newTask(body: object, who: Who = 'member'): Promise<any> {
  const res = await call(who, 'POST', '/tasks', {
    boardId: board.id,
    projectId: startingProjectId,
    ...body,
  });
  expect(res.status).toBe(201);
  return res.body;
}

/** Three new tasks on the board, titled `<prefix> 1..3`. */
async function threeTasks(prefix: string, body: object = {}): Promise<any[]> {
  const created = [];
  for (const n of [1, 2, 3]) created.push(await newTask({ title: `${prefix} ${n}`, ...body }));
  return created;
}

async function taskByNumber(number: number): Promise<any> {
  const res = await call('admin', 'GET', `/tasks/${number}`);
  return res.body;
}

async function eventTypesOf(entityId: string): Promise<string[]> {
  const rows = await db
    .select({ type: events.type })
    .from(events)
    .where(eq(events.entityId, entityId))
    .orderBy(asc(events.seq));
  return rows.map((row) => row.type);
}

async function lastEventOf(entityId: string, type: string): Promise<StoredEvent> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, entityId), eq(events.type, type)))
    .orderBy(asc(events.seq));
  return rows.at(-1) as StoredEvent;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  startingProjectId = await createTestProject(db, admin);
  colleague = await createTestUser(db, admin, { role: 'member', name: 'Cora Colega' });
  helper = await createTestUser(db, admin, { role: 'member', name: 'Hugo Ajudante' });
  guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  for (const [who, user] of Object.entries({ admin, member, guest })) {
    cookies[who as Who] = await loginAs(app, user);
  }

  // A board rule that refuses to move one task, so a bulk move has something to refuse.
  t.guards.register('task.move', async (_tx, _ctx, subject) => {
    const { task } = subject as { task: { title: string } };
    if (!task.title.includes('[não mover]')) return { kind: 'allow' };
    return { kind: 'block', ruleId: 'regra-trava', message: 'Esta tarefa não pode mudar de etapa' };
  });

  const boardFor = async (name: string, people: TestUser[]) => {
    const created = (await call('admin', 'POST', '/boards', { name })).body;
    for (const user of people) {
      const res = await call('admin', 'POST', `/boards/${created.id}/members`, {
        userId: user.id,
      });
      expect(res.status).toBe(201);
    }
    return created;
  };
  const stageOf = async (boardId: string, name: string, timeBehaviour: string) => {
    const res = await call('admin', 'POST', `/boards/${boardId}/stages`, { name, timeBehaviour });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  board = await boardFor('Produto', [member, colleague, helper, guest]);
  doingId = await stageOf(board.id, 'Fazendo', 'counting');
  doneId = await stageOf(board.id, 'Entregue', 'done');
  // Suporte has no `done` stage: nothing on it can be delivered.
  otherBoard = await boardFor('Suporte', [member]);
  otherStageId = await stageOf(otherBoard.id, 'Fila', 'paused');
  privateBoard = await boardFor('Diretoria', []);

  const client = (await call('admin', 'POST', '/clients', { name: 'Loja Azul' })).body;
  projectId = (await call('admin', 'POST', '/projects', { clientId: client.id, name: 'Site' })).body
    .id;

  const typeRow = async (name: string, shortName: string, isChainable: boolean) => {
    const [row] = await db
      .insert(taskTypes)
      .values({ companyId: admin.companyId, name, shortName, isChainable })
      .returning();
    return row!.id;
  };
  devType = await typeRow('Desenvolvimento', 'DEV', false);
  revisaoType = await typeRow('Revisão', 'REVISÃO', true);
});

afterAll(async () => {
  await t.close();
});

describe('the request', () => {
  test('501 numbers → 400, and nothing changes', async () => {
    const [task] = await threeTasks('Limite');
    const numbers = [task.number, ...Array.from({ length: 500 }, (_, i) => 1_000_000 + i)];

    const res = await bulk(numbers, { kind: 'setUrgent', isUrgent: true });

    expect(res.status).toBe(400);
    expect((await taskByNumber(task.number)).isUrgent).toBe(false);
  });

  test('no numbers, or the same number twice → 400', async () => {
    const [task] = await threeTasks('Repetida');
    expect((await bulk([], { kind: 'delete' })).status).toBe(400);
    expect((await bulk([task.number, task.number], { kind: 'delete' })).status).toBe(400);
  });

  test('an unknown kind, or setDates with no date → 400', async () => {
    const [task] = await threeTasks('Tipo errado');
    expect((await bulk([task.number], { kind: 'explode' })).status).toBe(400);
    expect((await bulk([task.number], { kind: 'setDates' })).status).toBe(400);
  });

  test('a guest → 403 for the whole request, and nothing changes', async () => {
    const [task] = await threeTasks('Convidado');

    const res = await bulk([task.number], { kind: 'delete' }, 'guest');

    expect(res.status).toBe(403);
    expect((await taskByNumber(task.number)).number).toBe(task.number);
  });

  test('needs a login', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks/bulk',
      payload: { numbers: [1], action: { kind: 'delete' } },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('tasks the actor cannot see', () => {
  test('are refused as not_found, exactly like numbers no task has, while the others change', async () => {
    const [visible] = await threeTasks('Visível');
    const hidden = await newTask({ boardId: privateBoard.id, title: 'Segredo' }, 'admin');
    const missing = 999_999;

    const res = await bulk([visible.number, hidden.number, missing], {
      kind: 'setUrgent',
      isUrgent: true,
    });

    expect(res.status).toBe(200);
    expect(res.body.changed).toEqual([visible.number]);
    const [forHidden, forMissing] = res.body.refused;
    expect(forHidden).toEqual({ number: hidden.number, code: 'not_found', message: 'Not found' });
    expect(forMissing).toEqual({ number: missing, code: 'not_found', message: 'Not found' });
    expect((await taskByNumber(hidden.number)).isUrgent).toBe(false);
  });
});

describe('deliver', () => {
  test('moves each task into the board’s done stage and lists the follow-ups to offer, creating none', async () => {
    const plain = await newTask({ title: 'Sem cadeia', stageId: doingId });
    const chained = await newTask({
      title: 'Com revisão',
      stageId: doingId,
      followups: [{ typeId: revisaoType }],
    });

    const res = await bulk([plain.number, chained.number], { kind: 'deliver' });

    expect(res.status).toBe(200);
    expect(res.body.changed).toEqual([plain.number, chained.number]);
    expect(res.body.refused).toEqual([]);
    expect(res.body.nextFollowups).toEqual([
      {
        number: chained.number,
        followup: {
          id: chained.chain.followups[0].id,
          title: `[REVISÃO] ${chained.number} - Com revisão`,
          typeName: 'Revisão',
        },
      },
    ]);
    expect((await taskByNumber(plain.number)).stageId).toBe(doneId);
    expect(await eventTypesOf(chained.id)).toContain('task.moved');
    const after = await taskByNumber(chained.number);
    expect(after.chain.followups[0].task).toBeNull();
  });

  test('a task already delivered is refused as already_delivered and stays where it is', async () => {
    const task = await newTask({ title: 'Já entregue', stageId: doneId });

    const res = await bulk([task.number], { kind: 'deliver' });

    expect(res.body.changed).toEqual([]);
    expect(res.body.refused).toEqual([
      { number: task.number, code: 'already_delivered', message: expect.any(String) },
    ]);
    expect(await eventTypesOf(task.id)).not.toContain('task.moved');
  });

  test('a task on a board with no done stage is refused as no_done_stage', async () => {
    const task = await newTask({ boardId: otherBoard.id, title: 'Suporte' });

    const res = await bulk([task.number], { kind: 'deliver' });

    expect(res.body.refused).toEqual([
      { number: task.number, code: 'no_done_stage', message: expect.any(String) },
    ]);
  });
});

describe('move', () => {
  test('puts each task at the end of the stage, in the order sent', async () => {
    const [first, second, third] = await threeTasks('Mover');

    const res = await bulk([third.number, first.number, second.number], {
      kind: 'move',
      boardId: board.id,
      stageId: doingId,
    });

    expect(res.body.changed).toEqual([third.number, first.number, second.number]);
    const moved = await Promise.all([third, first, second].map((x) => taskByNumber(x.number)));
    expect(moved.map((x) => x.stageId)).toEqual([doingId, doingId, doingId]);
    const positions = moved.map((x) => x.position);
    expect([...positions].sort()).toEqual(positions);
  });

  test('a task a board rule blocks is refused with the rule’s reason, while the others move', async () => {
    const free = await newTask({ title: 'Livre' });
    const locked = await newTask({ title: 'Presa [não mover]' });

    const res = await bulk([free.number, locked.number], {
      kind: 'move',
      boardId: board.id,
      stageId: doingId,
    });

    expect(res.body.changed).toEqual([free.number]);
    expect(res.body.refused).toEqual([
      { number: locked.number, code: 'blocked', message: 'Esta tarefa não pode mudar de etapa' },
    ]);
    expect((await taskByNumber(locked.number)).stageId).toBe(board.stages[0].id);
  });

  test('to a stage of another board changes the board, and the event says so', async () => {
    const task = await newTask({ title: 'Para o suporte', assigneeIds: [member.id] });

    const res = await bulk([task.number], {
      kind: 'move',
      boardId: otherBoard.id,
      stageId: otherStageId,
    });

    expect(res.body.changed).toEqual([task.number]);
    const after = await taskByNumber(task.number);
    expect(after).toMatchObject({ boardId: otherBoard.id, stageId: otherStageId });
    const moved = await lastEventOf(task.id, 'task.moved');
    expect(moved.payload).toMatchObject({
      fromBoardId: board.id,
      toBoardId: otherBoard.id,
      fromStageId: board.stages[0].id,
      toStageId: otherStageId,
    });
  });

  test('into a done stage also lists the follow-ups to offer', async () => {
    const chained = await newTask({ title: 'Revisar', followups: [{ typeId: revisaoType }] });

    const res = await bulk([chained.number], { kind: 'move', boardId: board.id, stageId: doneId });

    expect(res.body.nextFollowups.map((x: any) => x.number)).toEqual([chained.number]);
  });

  test('a board or stage the actor cannot see → 404; a stage of another board → 400; nothing moves', async () => {
    const [task] = await threeTasks('Destino ruim');
    const hiddenStage = privateBoard.stages[0].id;

    const hidden = await bulk([task.number], {
      kind: 'move',
      boardId: privateBoard.id,
      stageId: hiddenStage,
    });
    const mismatch = await bulk([task.number], {
      kind: 'move',
      boardId: board.id,
      stageId: otherStageId,
    });

    expect(hidden.status).toBe(404);
    expect(mismatch.status).toBe(400);
    expect((await taskByNumber(task.number)).stageId).toBe(board.stages[0].id);
  });
});

describe('assignees', () => {
  test('addAssignees adds the people missing, after those already there, one event each', async () => {
    const one = await newTask({ title: 'Alocar 1', assigneeIds: [colleague.id] });
    const two = await newTask({ title: 'Alocar 2' });

    const res = await bulk([one.number, two.number], {
      kind: 'addAssignees',
      userIds: [helper.id, colleague.id],
    });

    expect(res.body.changed).toEqual([one.number, two.number]);
    const names = async (x: any) => (await taskByNumber(x.number)).assignees.map((a: any) => a.id);
    expect(await names(one)).toEqual([colleague.id, helper.id]);
    expect(await names(two)).toEqual([helper.id, colleague.id]);
    const assignedOnOne = (await eventTypesOf(one.id)).filter((x) => x === 'task.assigned');
    expect(assignedOnOne).toHaveLength(2);
  });

  test('addAssignees refuses a task whose board the person cannot see, as invalid_assignee', async () => {
    const here = await newTask({ title: 'Aqui' });
    const there = await newTask({ boardId: otherBoard.id, title: 'Lá' });

    const res = await bulk([here.number, there.number], {
      kind: 'addAssignees',
      userIds: [colleague.id],
    });

    expect(res.body.changed).toEqual([here.number]);
    expect(res.body.refused).toEqual([
      { number: there.number, code: 'invalid_assignee', message: expect.any(String) },
    ]);
  });

  test('removeAssignees takes off only those people; clearAssignees takes off everyone', async () => {
    const assigneeIds = [member.id, colleague.id, helper.id];
    const [first, second] = await threeTasks('Desalocar', { assigneeIds });

    const removed = await bulk([first.number], {
      kind: 'removeAssignees',
      userIds: [colleague.id],
    });
    const cleared = await bulk([second.number], { kind: 'clearAssignees' });

    expect(removed.body.changed).toEqual([first.number]);
    expect(cleared.body.changed).toEqual([second.number]);
    const left = (await taskByNumber(first.number)).assignees.map((a: any) => a.id);
    expect(left).toEqual([member.id, helper.id]);
    expect((await taskByNumber(second.number)).assignees).toEqual([]);
    const unassigned = (await eventTypesOf(second.id)).filter((x) => x === 'task.unassigned');
    expect(unassigned).toHaveLength(3);
  });
});

describe('fields', () => {
  test('setDates changes only the dates sent; null clears one', async () => {
    const start = '2026-12-01T12:00:00.000Z';
    const [task] = await threeTasks('Datas', {
      desiredStartAt: start,
      desiredDueAt: '2026-12-10T12:00:00.000Z',
    });

    await bulk([task.number], { kind: 'setDates', desiredDueAt: '2026-12-20T12:00:00.000Z' });
    const due = await taskByNumber(task.number);
    await bulk([task.number], { kind: 'setDates', desiredStartAt: null });
    const cleared = await taskByNumber(task.number);

    expect(due).toMatchObject({ desiredStartAt: start, desiredDueAt: '2026-12-20T12:00:00.000Z' });
    expect(cleared).toMatchObject({
      desiredStartAt: null,
      desiredDueAt: '2026-12-20T12:00:00.000Z',
    });
  });

  test('setProject, setType and setUrgent change those fields on every task, through task.updated', async () => {
    const created = await threeTasks('Campos');
    const numbers = created.map((x) => x.number);

    await bulk(numbers, { kind: 'setProject', projectId });
    await bulk(numbers, { kind: 'setType', typeId: devType });
    await bulk(numbers, { kind: 'setUrgent', isUrgent: true });

    for (const task of created) {
      expect(await taskByNumber(task.number)).toMatchObject({
        projectId,
        typeId: devType,
        isUrgent: true,
      });
      const updates = (await eventTypesOf(task.id)).filter((x) => x === 'task.updated');
      expect(updates).toHaveLength(3);
    }

    // Every task belongs to a project (owner decision 2026-12-04): clearing it is refused.
    const cleared = await bulk(numbers, { kind: 'setProject', projectId: null });
    expect(cleared.status).toBe(400);
  });

  test('a project the actor cannot see → 404 for the whole request', async () => {
    const [task] = await threeTasks('Projeto oculto');
    const res = await bulk([task.number], {
      kind: 'setProject',
      projectId: '01HZZZZZZZZZZZZZZZZZZZZZZZ',
    });
    expect(res.status).toBe(404);
  });
});

describe('delete', () => {
  test('deletes every task, one task.deleted each', async () => {
    const created = await threeTasks('Apagar');
    const numbers = created.map((x) => x.number);

    const res = await bulk(numbers, { kind: 'delete' });

    expect(res.body.changed).toEqual(numbers);
    for (const task of created) {
      expect((await call('member', 'GET', `/tasks/${task.number}`)).status).toBe(404);
      expect(await eventTypesOf(task.id)).toContain('task.deleted');
    }
    const [left] = await db
      .select({ n: count() })
      .from(tasks)
      .where(and(inArray(tasks.number, numbers), eq(tasks.companyId, admin.companyId)));
    expect(left!.n).toBe(0);
  });
});

describe('the API document', () => {
  test('lists POST /tasks/bulk', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/tasks/bulk'] ?? {})).toEqual(['post']);
    expect(JSON.stringify(doc.paths['/api/v1/tasks/bulk'].post.responses['200'])).toContain(
      'nextFollowups',
    );
  });
});
