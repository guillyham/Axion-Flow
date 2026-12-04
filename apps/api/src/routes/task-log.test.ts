// Delivery 1, task A6: the task log, the "Registro" tab (spec §21). It is a read-only view of the
// task's rows in `events`: what happened to the task, never what people wrote in comments.
import { taskTypes, type Db } from '@rr/db';
import { newId } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import { createAttachment } from '../commands/attachments.js';
import { executeCommand } from '../commands/bus.js';
import {
  as,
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
let board: any;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;
let doneId: string;
let revisaoType: string;

type Reply = { status: number; body: any };

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  payload?: object,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function ok(who: Who, method: 'POST', path: string, payload?: object): Promise<any> {
  const res = await call(who, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function logOf(number: number, query = ''): Promise<any> {
  const res = await call('member', 'GET', `/tasks/${number}/log${query}`);
  expect(res.status).toBe(200);
  return res.body;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  projectId = await createTestProject(db, admin);
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Fábio de Fora' });
  for (const [who, user] of Object.entries({ admin, member, outsider })) {
    cookies[who as Who] = await loginAs(app, user);
  }
  board = await ok('admin', 'POST', '/boards', { name: 'Produto' });
  await ok('admin', 'POST', `/boards/${board.id}/members`, { userId: member.id });
  doneId = (
    await ok('admin', 'POST', `/boards/${board.id}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    })
  ).id;
  const [type] = await db
    .insert(taskTypes)
    .values({ companyId: admin.companyId, name: 'Revisão', shortName: 'REV', isChainable: true })
    .returning();
  revisaoType = type!.id;
});

afterAll(async () => {
  await t.close();
});

describe('GET /tasks/:number/log', () => {
  test('lists created, assigned and moved newest first, with who did it', async () => {
    const task = await ok('admin', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Com histórico',
      assigneeIds: [member.id],
    });
    t.clock.advance(1000);
    await ok('member', 'POST', `/tasks/${task.number}/move`, { stageId: doneId });

    const log = await logOf(task.number);

    expect(log.items.map((entry: any) => [entry.type, entry.actor])).toEqual([
      ['task.moved', { id: member.id, name: 'Márcio Membro' }],
      ['task.assigned', { id: admin.id, name: 'Ana Admin' }],
      ['task.created', { id: admin.id, name: 'Ana Admin' }],
    ]);
    expect(log.items[0]).toEqual({
      id: expect.any(String),
      at: expect.any(String),
      actor: { id: member.id, name: 'Márcio Membro' },
      type: 'task.moved',
      data: expect.objectContaining({ fromStageId: board.stages[0].id, toStageId: doneId }),
    });
    expect(log.items[1].data).toEqual({ userId: member.id });
    expect(log.nextCursor).toBeNull();
  });

  test('pages with limit and cursor', async () => {
    const task = await ok('admin', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Paginada',
      assigneeIds: [member.id, admin.id],
    });

    const first = await logOf(task.number, '?limit=2');
    const second = await logOf(task.number, `?limit=2&cursor=${first.nextCursor}`);

    expect([...first.items, ...second.items].map((entry: any) => entry.type)).toEqual([
      'task.assigned',
      'task.assigned',
      'task.created',
    ]);
    expect(second.nextCursor).toBeNull();
  });

  test('includes files added and comment copies, not what comments say', async () => {
    const main = await ok('admin', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Principal',
      followups: [{ typeId: revisaoType }],
    });
    await ok('admin', 'POST', `/tasks/${main.number}/move`, { stageId: doneId });
    const followup = await ok('admin', 'POST', `/followups/${main.chain.followups[0].id}/create`);
    await ok('member', 'POST', `/tasks/${main.number}/comments`, { body: 'Segredo do comentário' });
    const copied = await ok('member', 'POST', `/tasks/${followup.number}/comments`, {
      body: 'Também na principal',
      alsoOnMain: true,
    });
    const { result: file } = await executeCommand(db, as(member), createAttachment, {
      number: main.number,
      commentId: null,
      fileKey: newId(),
      fileName: 'contrato.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1234,
    });

    const mainLog = await logOf(main.number);
    const followupLog = await logOf(followup.number);

    expect(JSON.stringify(mainLog)).not.toContain('Segredo do comentário');
    expect(JSON.stringify(mainLog)).not.toContain('Também na principal');
    expect(mainLog.items.slice(0, 2)).toEqual([
      expect.objectContaining({
        type: 'attachment.created',
        data: {
          attachmentId: file.id,
          commentId: null,
          fileName: 'contrato.pdf',
          contentType: 'application/pdf',
          sizeBytes: 1234,
        },
      }),
      expect.objectContaining({
        type: 'comment.copied',
        data: {
          commentId: expect.any(String),
          fromTaskNumber: followup.number,
          toTaskNumber: main.number,
        },
      }),
    ]);
    expect(followupLog.items[0]).toEqual(
      expect.objectContaining({
        type: 'comment.copied',
        data: { commentId: copied.id, fromTaskNumber: followup.number, toTaskNumber: main.number },
      }),
    );
    expect(followupLog.items.map((entry: any) => entry.type)).toContain('followup.created');
  });

  test('includes the task’s time: play, pause and adjustments (spec §24)', async () => {
    const task = await ok('member', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Com cronômetro',
      assigneeIds: [member.id],
    });
    await ok('member', 'POST', `/tasks/${task.number}/timer/start`);
    await ok('member', 'POST', `/tasks/${task.number}/timer/pause`);
    await ok('member', 'POST', `/tasks/${task.number}/time-entries`, {
      workedOn: '2026-11-27',
      durationSeconds: 1800,
    });

    const log = await logOf(task.number);

    expect(log.items.slice(0, 3).map((entry: any) => entry.type)).toEqual([
      'time_entry.added',
      'time_entry.stopped',
      'time_entry.started',
    ]);
    expect(log.items[0].actor).toEqual({ id: member.id, name: member.name });
  });

  test('answers 404 for a task the reader cannot see, or one that was deleted', async () => {
    const task = await ok('admin', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Some',
    });
    expect((await call('outsider', 'GET', `/tasks/${task.number}/log`)).status).toBe(404);

    expect((await call('admin', 'DELETE', `/tasks/${task.number}`)).status).toBe(204);
    expect((await call('member', 'GET', `/tasks/${task.number}/log`)).status).toBe(404);
  });

  test('is in the API document', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/tasks/{number}/log'] ?? {})).toEqual(['get']);
  });
});
