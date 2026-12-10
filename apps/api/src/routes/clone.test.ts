// Delivery 1, task A5: Clonar (spec §26). A clone is a new task with a new number, made from
// another; the person picks the title, board and stage, and which parts to copy. Comments and the
// task log are never copied.
import { events, taskTypes, type Db } from '@rr/db';
import { TASK_TITLE_MAX, type StoredEvent } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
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
let guest: TestUser;
const cookies = {} as Record<'admin' | 'member' | 'colleague' | 'guest', string>;
type Who = keyof typeof cookies;

let board: any;
let doingId: string;
let otherBoard: any;
let privateBoard: any;
let projectId: string;
let devType: string;
let revisaoType: string;
let testeType: string;

type Reply = { status: number; body: any; raw: Buffer };

async function call(
  who: Who,
  method: 'GET' | 'POST',
  path: string,
  payload?: unknown,
  headers: Record<string, string> = {},
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who], ...headers },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  const isJson = String(res.headers['content-type'] ?? '').startsWith('application/json');
  return { status: res.statusCode, body: isJson ? res.json() : null, raw: res.rawPayload };
}

async function newTask(body: object, who: Who = 'member'): Promise<any> {
  const res = await call(who, 'POST', '/tasks', { boardId: board.id, projectId, ...body });
  expect(res.status).toBe(201);
  return res.body;
}

async function upload(number: number, name: string, data: string): Promise<any> {
  const body = new FormData();
  body.append('file', new Blob([data], { type: 'text/plain' }), name);
  const request = new Request('http://localhost/', { method: 'POST', body });
  const res = await app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${number}/attachments`,
    headers: { cookie: cookies.member, 'content-type': request.headers.get('content-type')! },
    payload: Buffer.from(await request.arrayBuffer()),
  });
  expect(res.statusCode).toBe(201);
  return res.json();
}

async function clone(number: number, body: object, who: Who = 'member'): Promise<Reply> {
  return call(who, 'POST', `/tasks/${number}/clone`, body);
}

async function eventsOf(entityId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, entityId))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

/**
 * A task with everything a clone can copy: a description, two assignees, two follow-ups, a file
 * on the task and a file on a comment, plus dates and urgency (never copied).
 */
async function fullTask(title: string): Promise<any> {
  const task = await newTask({
    title,
    stageId: doingId,
    typeId: devType,
    projectId,
    description: '<p>Primeira linha</p><p>Segunda linha</p>',
    assigneeIds: [colleague.id, member.id],
    desiredDueAt: '2026-12-20T15:00:00.000Z',
    isUrgent: true,
    followups: [{ typeId: revisaoType, maxDurationMinutes: 60 }, { typeId: testeType }],
  });
  await upload(task.number, 'especificação.txt', 'o que fazer');
  const onComment = await upload(task.number, 'print.txt', 'como está');
  const comment = await call('member', 'POST', `/tasks/${task.number}/comments`, {
    body: 'Segue o print',
    attachmentIds: [onComment.id],
  });
  expect(comment.status).toBe(201);
  return task;
}

const everything = { assignees: true, attachments: true, description: true, followups: true };

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  colleague = await createTestUser(db, admin, { role: 'member', name: 'Cora Colega' });
  guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  for (const [who, user] of Object.entries({ admin, member, colleague, guest })) {
    cookies[who as Who] = await loginAs(app, user);
  }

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
  board = await boardFor('Produto', [member, colleague, guest]);
  otherBoard = await boardFor('Suporte', [member]);
  privateBoard = await boardFor('Diretoria', []);
  doingId = (
    await call('admin', 'POST', `/boards/${board.id}/stages`, {
      name: 'Fazendo',
      timeBehaviour: 'counting',
    })
  ).body.id;

  const client = (await call('admin', 'POST', '/clients', { name: 'Loja Azul' })).body;
  projectId = (await call('admin', 'POST', '/projects', { clientId: client.id, name: 'Site' })).body
    .id;

  const companyId = admin.companyId;
  const typeRow = async (name: string, shortName: string, isChainable: boolean) => {
    const [row] = await db
      .insert(taskTypes)
      .values({ companyId, name, shortName, isChainable })
      .returning();
    return row!.id;
  };
  devType = await typeRow('Desenvolvimento', 'DEV', false);
  revisaoType = await typeRow('Revisão', 'REVISÃO', true);
  testeType = await typeRow('Teste', 'TESTE', true);
});

afterAll(async () => {
  await t.close();
});

describe('cloning a task', () => {
  test('with everything → a new task with the same assignees, description, files and follow-ups, no comments', async () => {
    const original = await fullTask('Página de checkout');

    const res = await clone(original.number, {
      boardId: board.id,
      stageId: doingId,
      copy: everything,
    });

    expect(res.status).toBe(201);
    const copy = res.body;
    expect(copy.number).not.toBe(original.number);
    expect(copy).toMatchObject({
      title: '(cópia) Página de checkout',
      boardId: board.id,
      stageId: doingId,
      typeId: devType,
      projectId,
      description: '<p>Primeira linha</p><p>Segunda linha</p>',
      assignees: original.assignees,
      createdFrom: null,
      flags: [],
    });
    expect(copy.chain.main).toBeNull();
    expect(
      copy.chain.followups.map((item: any) => [item.typeId, item.maxDurationMinutes, item.task]),
    ).toEqual([
      [revisaoType, 60, null],
      [testeType, null, null],
    ]);
    expect(copy.chain.followups[0].id).not.toBe(original.chain.followups[0].id);

    const comments = await call('member', 'GET', `/tasks/${copy.number}/comments`);
    expect(comments.body.items).toEqual([]);
  });

  test('copied files are new attachments of the clone, on no comment, with the same bytes', async () => {
    const original = await fullTask('Com arquivos');
    const copy = (
      await clone(original.number, { boardId: board.id, stageId: doingId, copy: everything })
    ).body;

    const files = (await call('member', 'GET', `/tasks/${copy.number}/attachments`)).body.items;
    const originals = (await call('member', 'GET', `/tasks/${original.number}/attachments`)).body
      .items;
    expect(files.map((file: any) => file.fileName).sort()).toEqual([
      'especificação.txt',
      'print.txt',
    ]);
    expect(files.every((file: any) => file.commentId === null)).toBe(true);
    const originalIds = new Set(originals.map((file: any) => file.id));
    expect(files.some((file: any) => originalIds.has(file.id))).toBe(false);

    const print = files.find((file: any) => file.fileName === 'print.txt');
    const download = await call('member', 'GET', `/attachments/${print.id}/download`);
    expect(download.status).toBe(200);
    expect(download.raw.toString()).toBe('como está');
  });

  test('the clone records task.cloned with the original number; the original is untouched', async () => {
    const original = await fullTask('Rastreável');
    const before = await eventsOf(original.id);

    const copy = (
      await clone(original.number, { boardId: board.id, stageId: doingId, copy: everything })
    ).body;

    const types = (await eventsOf(copy.id)).map((event) => event.type);
    expect(types).toEqual(['task.created', 'task.cloned', 'task.assigned', 'task.assigned']);
    const cloned = (await eventsOf(copy.id)).find((event) => event.type === 'task.cloned')!;
    expect(cloned.payload).toEqual({ fromNumber: original.number });
    expect(await eventsOf(original.id)).toEqual(before);
    const files = (await call('member', 'GET', `/tasks/${copy.number}/attachments`)).body.items;
    for (const file of files) {
      expect((await eventsOf(file.id)).map((event) => event.type)).toEqual(['attachment.created']);
    }
  });

  test('with nothing → only the title, board, stage, type and project', async () => {
    const original = await fullTask('Só o básico');

    const res = await clone(original.number, { boardId: board.id, stageId: doingId });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      title: '(cópia) Só o básico',
      boardId: board.id,
      stageId: doingId,
      typeId: devType,
      projectId,
      description: null,
      assignees: [],
      desiredStartAt: null,
      desiredDueAt: null,
      isUrgent: false,
      chain: { main: null, followups: [] },
    });
    const files = await call('member', 'GET', `/tasks/${res.body.number}/attachments`);
    expect(files.body.items).toEqual([]);
  });

  test('a title given by the person replaces the default one', async () => {
    const original = await newTask({ title: 'Original' });
    const res = await clone(original.number, {
      title: 'Outra coisa',
      boardId: board.id,
      stageId: doingId,
    });
    expect(res.status).toBe(201);
    expect(res.body.title).toBe('Outra coisa');
  });

  test('the default title is cut to the longest a title may be', async () => {
    const original = await newTask({ title: 'x'.repeat(TASK_TITLE_MAX) });
    const res = await clone(original.number, { boardId: board.id, stageId: doingId });
    expect(res.status).toBe(201);
    expect(res.body.title).toHaveLength(TASK_TITLE_MAX);
    expect(res.body.title.startsWith('(cópia) xxx')).toBe(true);
  });

  test('to another board → at the end of that stage; assignees who do not see it are left out', async () => {
    const original = await newTask({
      title: 'Mudar de quadro',
      assigneeIds: [colleague.id, member.id],
    });
    const stageId = otherBoard.stages[0].id;

    const res = await clone(original.number, {
      boardId: otherBoard.id,
      stageId,
      copy: { assignees: true },
    });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ boardId: otherBoard.id, stageId });
    expect(res.body.assignees).toMatchObject([{ id: member.id, name: member.name }]);
  });

  test('the follow-ups of a follow-up task are its own (none): the clone is not in the chain', async () => {
    const main = await newTask({ title: 'Principal', followups: [{ typeId: revisaoType }] });
    const created = await call('member', 'POST', `/followups/${main.chain.followups[0].id}/create`);
    expect(created.status).toBe(201);

    const res = await clone(created.body.number, {
      boardId: board.id,
      stageId: doingId,
      copy: everything,
    });

    expect(res.status).toBe(201);
    expect(res.body.chain).toEqual({ main: null, followups: [], isEnabled: true });
  });
});

describe('what a clone may not do', () => {
  test('a target board the actor cannot see → 404', async () => {
    const original = await newTask({ title: 'Para a diretoria' });
    const res = await clone(original.number, {
      boardId: privateBoard.id,
      stageId: privateBoard.stages[0].id,
    });
    expect(res.status).toBe(404);
  });

  test('a task the actor cannot see → 404', async () => {
    const original = await newTask({ title: 'Do suporte' });
    const onOther = await clone(original.number, {
      boardId: otherBoard.id,
      stageId: otherBoard.stages[0].id,
    });
    expect(onOther.status).toBe(201);
    const res = await clone(
      onOther.body.number,
      { boardId: board.id, stageId: doingId },
      'colleague',
    );
    expect(res.status).toBe(404);
  });

  test('a stage of another board → 400 validation on stageId', async () => {
    const original = await newTask({ title: 'Etapa errada' });
    const res = await clone(original.number, {
      boardId: board.id,
      stageId: otherBoard.stages[0].id,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation');
    expect(res.body.error.details.issues[0].path).toBe('stageId');
  });

  test('a guest → 403', async () => {
    const original = await newTask({ title: 'Convidado olha' });
    const res = await clone(original.number, { boardId: board.id, stageId: doingId }, 'guest');
    expect(res.status).toBe(403);
  });
});

describe('the API document', () => {
  test('lists POST /tasks/{number}/clone', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/tasks/{number}/clone'] ?? {})).toEqual(['post']);
    const body = JSON.stringify(doc.paths['/api/v1/tasks/{number}/clone'].post.requestBody);
    expect(body).toContain('attachments');
  });
});
