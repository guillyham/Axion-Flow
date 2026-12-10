// Delivery 1, task A1: description, assignees, "created from", soft delete and task types.
import { events, tasks, taskTypes, type Db } from '@rr/db';
import { newId, type StoredEvent } from '@rr/shared';
import { asc, count, eq } from 'drizzle-orm';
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
let manager: TestUser;
let member: TestUser;
let guest: TestUser;
/** A member of the company who is on no board. */
let outsider: TestUser;
let otherAdmin: TestUser;
const cookies = {} as Record<
  'admin' | 'manager' | 'member' | 'guest' | 'outsider' | 'otherAdmin',
  string
>;
type Who = keyof typeof cookies;

/** Created by the manager, with the member and the guest on it. */
let board: any;
/** Created by the admin, with nobody on it: only the admin sees it. */
let hiddenBoard: any;
/** Every task belongs to a project; the company's projects are visible to all its people. */
let projectId: string;

type Reply = { status: number; body: any };

async function call(
  who: Who | null,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: who === null ? {} : { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function eventCount(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(events);
  return row!.n;
}

async function writing<T>(howMany: number, fn: () => Promise<T>): Promise<T> {
  const before = await eventCount();
  const result = await fn();
  expect((await eventCount()) - before).toBe(howMany);
  return result;
}

async function eventsOf(entityId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, entityId))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

async function newTask(body: object, who: Who = 'member'): Promise<any> {
  const res = await call(who, 'POST', '/tasks', { projectId, ...body });
  expect(res.status).toBe(201);
  return res.body;
}

async function listAll(who: Who, path: string): Promise<any[]> {
  const items: any[] = [];
  let cursor: string | null = null;
  do {
    const sep = path.includes('?') ? '&' : '?';
    const { status, body } = await call(
      who,
      'GET',
      `${path}${sep}limit=100${cursor ? `&cursor=${cursor}` : ''}`,
    );
    expect(status).toBe(200);
    items.push(...body.items);
    cursor = body.nextCursor;
  } while (cursor);
  return items;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  manager = await createTestUser(db, admin, { role: 'manager', name: 'Gabi Gestora' });
  guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Fábio de Fora' });
  ({ admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' }));
  const users = { admin, manager, member, guest, outsider, otherAdmin };
  for (const [who, user] of Object.entries(users)) {
    cookies[who as Who] = await loginAs(app, user);
  }

  board = (await call('manager', 'POST', '/boards', { name: 'Produto' })).body;
  for (const user of [member, guest]) {
    const res = await call('manager', 'POST', `/boards/${board.id}/members`, { userId: user.id });
    expect(res.status).toBe(201);
  }
  hiddenBoard = (await call('admin', 'POST', '/boards', { name: 'Particular' })).body;
  expect(hiddenBoard.id).toBeDefined();
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

describe('login is required', () => {
  test.each([
    ['DELETE', '/tasks/1'],
    ['GET', '/task-types'],
  ] as const)('%s %s without credentials → 401', async (method, path) => {
    const { status, body } = await call(null, method, path);
    expect(status).toBe(401);
    expect(body.error.code).toBe('unauthenticated');
  });
});

describe('description and assignees', () => {
  test('create with a description and two assignees: both in order, two task.assigned', async () => {
    const created = await writing(3, () =>
      newTask({
        boardId: board.id,
        title: 'Com responsáveis',
        description: '<p>Primeira linha</p><p>Segunda linha</p>',
        assigneeIds: [member.id, manager.id],
      }),
    );
    expect(created).toMatchObject({
      description: '<p>Primeira linha</p><p>Segunda linha</p>',
      assignees: [
        { id: member.id, name: member.name },
        { id: manager.id, name: manager.name },
      ],
      createdFrom: null,
    });

    const history = await eventsOf(created.id);
    expect(history.map((e) => e.type)).toEqual(['task.created', 'task.assigned', 'task.assigned']);
    expect(history.slice(1).map((e) => e.payload)).toEqual([
      { userId: member.id },
      { userId: manager.id },
    ]);
    expect(history[0]!.payload).toMatchObject({
      after: { description: '<p>Primeira linha</p><p>Segunda linha</p>', createdFromTaskId: null },
    });

    // Reading it back gives the same.
    const read = await call('guest', 'GET', `/tasks/${created.number}`);
    expect(read.status).toBe(200);
    expect(read.body.assignees.map((a: { id: string }) => a.id)).toEqual([member.id, manager.id]);
    const listed = (await listAll('member', `/tasks?boardId=${board.id}`)).find(
      (task) => task.id === created.id,
    );
    expect(listed).toMatchObject({
      description: '<p>Primeira linha</p><p>Segunda linha</p>',
      // The same people; whether one may take them off is each reader's own (`canUnassign`).
      assignees: read.body.assignees.map(({ id, name }: { id: string; name: string }) => ({
        id,
        name,
      })),
      createdFrom: null,
    });
  });

  test('a task without them has no description and no assignees', async () => {
    const plain = await writing(1, () => newTask({ boardId: board.id, title: 'Simples' }));
    expect(plain).toMatchObject({ description: null, assignees: [], createdFrom: null });
  });

  test('patch to one assignee: one task.unassigned; adding one: one task.assigned', async () => {
    const task = await newTask({
      boardId: board.id,
      title: 'Troca de responsáveis',
      assigneeIds: [member.id, manager.id],
    });
    const path = `/tasks/${task.number}`;

    const fewer = await writing(1, () =>
      call('member', 'PATCH', path, { assigneeIds: [manager.id] }),
    );
    expect(fewer.status).toBe(200);
    expect(fewer.body.assignees).toMatchObject([{ id: manager.id, name: manager.name }]);
    let last = (await eventsOf(task.id)).at(-1)!;
    expect(last).toMatchObject({ type: 'task.unassigned', payload: { userId: member.id } });

    const more = await writing(1, () =>
      call('member', 'PATCH', path, { assigneeIds: [manager.id, admin.id] }),
    );
    expect(more.body.assignees.map((a: { id: string }) => a.id)).toEqual([manager.id, admin.id]);
    last = (await eventsOf(task.id)).at(-1)!;
    expect(last).toMatchObject({ type: 'task.assigned', payload: { userId: admin.id } });

    // The same people again: nothing changes.
    const same = await writing(0, () =>
      call('member', 'PATCH', path, { assigneeIds: [manager.id, admin.id] }),
    );
    expect(same.status).toBe(200);

    // Nobody: one task.unassigned each.
    const none = await writing(2, () => call('member', 'PATCH', path, { assigneeIds: [] }));
    expect(none.body.assignees).toEqual([]);
  });

  test('a description can be changed and cleared, with task.updated', async () => {
    const task = await newTask({
      boardId: board.id,
      title: 'Descrita',
      description: '<p>Antes</p>',
    });
    const path = `/tasks/${task.number}`;
    const changed = await writing(1, () =>
      call('member', 'PATCH', path, { description: '<p><strong>Depois</strong></p>' }),
    );
    expect(changed.body.description).toBe('<p><strong>Depois</strong></p>');
    expect((await eventsOf(task.id)).at(-1)).toMatchObject({
      type: 'task.updated',
      payload: {
        before: { description: '<p>Antes</p>' },
        after: { description: '<p><strong>Depois</strong></p>' },
      },
    });
    // The same description again is no change.
    await writing(0, () =>
      call('member', 'PATCH', path, { description: '<p><strong>Depois</strong></p>' }),
    );
    const cleared = await writing(1, () => call('member', 'PATCH', path, { description: null }));
    expect(cleared.body.description).toBeNull();
    await writing(0, () => call('member', 'PATCH', path, { description: null }));
  });

  test('a description is stored as sanitized HTML: no script survives, on create or edit', async () => {
    const task = await newTask({
      boardId: board.id,
      title: 'Com script',
      description: '<p>oi<script>alert(1)</script><img src="x" onerror="alert(2)"></p>',
    });
    expect(task.description).toBe('<p>oi</p>');

    const edited = await call('member', 'PATCH', `/tasks/${task.number}`, {
      description: '<p><a href="javascript:alert(3)" onclick="alert(4)">clique</a></p>',
    });
    expect(edited.body.description).toBe(
      '<p><a rel="noopener noreferrer nofollow" target="_blank">clique</a></p>',
    );
    const [event] = (await eventsOf(task.id)).filter((e) => e.type === 'task.updated');
    expect(JSON.stringify(event!.payload)).not.toMatch(/javascript|onclick|<script/);
  });

  test('a plain-text description from an API client becomes one paragraph per line', async () => {
    const task = await newTask({ boardId: board.id, title: 'Texto', description: 'um\ndois' });
    expect(task.description).toBe('<p>um</p><p>dois</p>');
  });

  test('a description with no text (the editor’s empty document) is none', async () => {
    const task = await newTask({ boardId: board.id, title: 'Vazia', description: '<p></p>' });
    expect(task.description).toBeNull();
  });

  test('an assignee who cannot see the board → 422 invalid_assignee, nothing written', async () => {
    const someoneElse = await seedCompany(db, { name: 'Terceira' });
    const refused = [outsider.id, otherAdmin.id, someoneElse.member.id, newId()];
    for (const userId of refused) {
      const res = await writing(0, () =>
        call('member', 'POST', '/tasks', {
          boardId: board.id,
          projectId,
          title: 'Não pode',
          assigneeIds: [member.id, userId],
        }),
      );
      expect([userId, res.status]).toEqual([userId, 422]);
      expect(res.body.error.code).toBe('invalid_assignee');
    }

    const task = await newTask({ boardId: board.id, title: 'Existente' });
    const res = await writing(0, () =>
      call('member', 'PATCH', `/tasks/${task.number}`, { assigneeIds: [outsider.id] }),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('invalid_assignee');
  });

  test('an inactive person cannot be assigned', async () => {
    const away = await createTestUser(db, admin, { role: 'admin', isActive: false });
    const res = await writing(0, () =>
      call('member', 'POST', '/tasks', {
        boardId: board.id,
        projectId,
        title: 'X',
        assigneeIds: [away.id],
      }),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('invalid_assignee');
  });

  test('more than 20 assignees, or the same one twice, is a validation error', async () => {
    const many = Array.from({ length: 21 }, () => member.id);
    for (const assigneeIds of [many, [member.id, member.id]]) {
      const res = await writing(0, () =>
        call('member', 'POST', '/tasks', { boardId: board.id, projectId, title: 'X', assigneeIds }),
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('validation');
    }
  });
});

describe('created from another task', () => {
  test('createdFromNumber sets createdFrom; a task the actor cannot see → 404', async () => {
    const original = await newTask({ boardId: board.id, title: 'Original' });
    const copy = await writing(1, () =>
      newTask({ boardId: board.id, title: 'A partir dela', createdFromNumber: original.number }),
    );
    expect(copy.createdFrom).toEqual({ number: original.number });
    expect((await eventsOf(copy.id))[0]!.payload).toMatchObject({
      after: { createdFromTaskId: original.id },
    });
    expect((await call('guest', 'GET', `/tasks/${copy.number}`)).body.createdFrom).toEqual({
      number: original.number,
    });

    const hidden = await newTask({ boardId: hiddenBoard.id, title: 'Escondida' }, 'admin');
    for (const number of [hidden.number, 999_999]) {
      const res = await writing(0, () =>
        call('member', 'POST', '/tasks', {
          boardId: board.id,
          projectId,
          title: 'Não',
          createdFromNumber: number,
        }),
      );
      expect([number, res.status]).toEqual([number, 404]);
      expect(res.body.error.code).toBe('not_found');
    }
  });

  test('createdFromNumber is not accepted by PATCH', async () => {
    const task = await newTask({ boardId: board.id, title: 'Sem origem' });
    const res = await call('member', 'PATCH', `/tasks/${task.number}`, {
      createdFromNumber: task.number,
    });
    expect(res.status).toBe(400);
  });
});

describe('delete', () => {
  test('delete → 204 and task.deleted; then the task is gone everywhere', async () => {
    const task = await newTask({ boardId: board.id, title: 'Para apagar' });
    const path = `/tasks/${task.number}`;
    const res = await writing(1, () => call('member', 'DELETE', path));
    expect(res.status).toBe(204);
    expect(res.body).toBeNull();
    expect((await eventsOf(task.id)).at(-1)).toMatchObject({
      type: 'task.deleted',
      entityType: 'task',
      payload: { number: task.number },
    });

    // The row is gone; its number is kept taken (spec §28).
    expect(await db.select().from(tasks).where(eq(tasks.id, task.id))).toEqual([]);

    for (const who of ['admin', 'member'] as const) {
      const read = await call(who, 'GET', path);
      expect([who, read.status]).toEqual([who, 404]);
      const listed = await listAll(who, `/tasks?boardId=${board.id}`);
      expect(listed.map((x) => x.id)).not.toContain(task.id);
    }
    await writing(0, async () => {
      expect((await call('member', 'DELETE', path)).status).toBe(404);
      expect((await call('member', 'PATCH', path, { title: 'Volta' })).status).toBe(404);
      const move = await call('member', 'POST', `${path}/move`, { stageId: task.stageId });
      expect(move.status).toBe(404);
    });

    // Its number is not given out again.
    const next = await newTask({ boardId: board.id, title: 'Depois da apagada' });
    expect(next.number).toBeGreaterThan(task.number);
  });

  test('a task created from a deleted one keeps createdFrom', async () => {
    const original = await newTask({ boardId: board.id, title: 'Origem apagada' });
    const copy = await newTask({
      boardId: board.id,
      title: 'Filha',
      createdFromNumber: original.number,
    });
    expect((await call('member', 'DELETE', `/tasks/${original.number}`)).status).toBe(204);
    const read = await call('member', 'GET', `/tasks/${copy.number}`);
    expect(read.status).toBe(200);
    expect(read.body.createdFrom).toEqual({ number: original.number });
  });

  test('a guest cannot delete (403); someone who cannot see the task gets 404', async () => {
    const task = await newTask({ boardId: board.id, title: 'Protegida' });
    await writing(0, async () => {
      expect((await call('guest', 'DELETE', `/tasks/${task.number}`)).status).toBe(403);
      for (const who of ['outsider', 'otherAdmin'] as const) {
        const res = await call(who, 'DELETE', `/tasks/${task.number}`);
        expect([who, res.status]).toEqual([who, 404]);
      }
    });
    expect((await call('member', 'GET', `/tasks/${task.number}`)).status).toBe(200);
  });
});

describe('task types', () => {
  test('GET /task-types lists the company types, by name, with which can be chained', async () => {
    const companyId = admin.companyId;
    await db.insert(taskTypes).values([
      { companyId, name: 'Revisão', shortName: 'REVISÃO', color: '#7C3AED', isChainable: true },
      { companyId, name: 'Desenvolvimento', shortName: 'DEV', color: '#2563EB' },
      { companyId, name: 'Avulsa', shortName: null, color: null },
    ]);
    await db
      .insert(taskTypes)
      .values({ companyId: otherAdmin.companyId, name: 'Deles', shortName: 'D', color: null });

    for (const who of ['member', 'guest', 'outsider'] as const) {
      const res = await call(who, 'GET', '/task-types');
      expect([who, res.status]).toEqual([who, 200]);
      expect(res.body.items.map((x: any) => [x.name, x.shortName, x.color, x.isChainable])).toEqual(
        [
          ['Avulsa', null, null, false],
          ['Desenvolvimento', 'DEV', '#2563EB', false],
          ['Revisão', 'REVISÃO', '#7C3AED', true],
        ],
      );
      expect(Object.keys(res.body.items[0]).sort()).toEqual([
        'color',
        'id',
        'isChainable',
        'isHidden',
        'name',
        'shortName',
        'standardEffortMinutes',
        'workKind',
      ]);
    }
    const theirs = await call('otherAdmin', 'GET', '/task-types');
    expect(theirs.body.items.map((x: any) => x.name)).toEqual(['Deles']);
  });
});

describe('the API document', () => {
  test('lists DELETE /tasks/{number} and GET /task-types with the new task fields', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/tasks/{number}'] ?? {}).sort()).toEqual([
      'delete',
      'get',
      'patch',
    ]);
    expect(Object.keys(doc.paths['/api/v1/task-types'] ?? {}).sort()).toEqual(['get', 'post']);
    const task = JSON.stringify(doc.paths['/api/v1/tasks/{number}'].get.responses['200']);
    for (const field of ['description', 'assignees', 'createdFrom']) {
      expect(task).toContain(field);
    }
    const create = JSON.stringify(doc.paths['/api/v1/tasks'].post.requestBody);
    for (const field of ['description', 'assigneeIds', 'createdFromNumber']) {
      expect(create).toContain(field);
    }
  });
});
