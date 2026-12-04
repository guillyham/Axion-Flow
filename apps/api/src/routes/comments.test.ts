// Delivery 1, task A3: comments on a task, and the copy to the main task of a chain
// ("Adicionar comentário à tarefa principal #N", spec §22).
import { events, taskComments, tasks, taskTypes, type Db } from '@rr/db';
import { type StoredEvent } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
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
let colleague: TestUser;
let guest: TestUser;
let outsider: TestUser;
let stranger: TestUser;
const cookies = {} as Record<
  'admin' | 'manager' | 'member' | 'colleague' | 'guest' | 'outsider' | 'stranger',
  string
>;
type Who = keyof typeof cookies;

let board: any;
let privateBoard: any;
let doneId: string;
let devType: string;
let revisaoType: string;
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

async function newTask(body: object, who: Who = 'member', boardId?: string): Promise<any> {
  const res = await call(who, 'POST', '/tasks', {
    boardId: boardId ?? board.id,
    projectId,
    ...body,
  });
  expect(res.status).toBe(201);
  return res.body;
}

async function comment(number: number, body: object, who: Who = 'member'): Promise<any> {
  const res = await call(who, 'POST', `/tasks/${number}/comments`, body);
  expect(res.status).toBe(201);
  return res.body;
}

async function list(number: number, who: Who = 'member', query = ''): Promise<any> {
  const res = await call(who, 'GET', `/tasks/${number}/comments${query}`);
  expect(res.status).toBe(200);
  return res.body;
}

async function eventsOf(entityId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, entityId))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

/** A main task with a Revisão follow-up, and that follow-up created: `{ main, followup }`. */
async function chain(title: string, boardId?: string, who: Who = 'member') {
  const main = await newTask(
    { title, typeId: devType, followups: [{ typeId: revisaoType }] },
    who,
    boardId,
  );
  const moved = await call(who, 'POST', `/tasks/${main.number}/move`, {
    stageId: boardId === undefined ? doneId : privateBoard.doneId,
  });
  expect(moved.status).toBe(200);
  const created = await call(who, 'POST', `/followups/${main.chain.followups[0].id}/create`);
  expect(created.status).toBe(201);
  return { main, followup: created.body };
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  manager = await createTestUser(db, admin, { role: 'manager', name: 'Gabi Gestora' });
  colleague = await createTestUser(db, admin, { role: 'member', name: 'Cora Colega' });
  guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Fábio de Fora' });
  ({ admin: stranger } = await seedCompany(db, { name: 'Outra Empresa' }));
  for (const [who, user] of Object.entries({
    admin,
    manager,
    member,
    colleague,
    guest,
    outsider,
    stranger,
  })) {
    cookies[who as Who] = await loginAs(app, user);
  }

  board = (await call('manager', 'POST', '/boards', { name: 'Produto' })).body;
  for (const user of [member, colleague, guest]) {
    const res = await call('manager', 'POST', `/boards/${board.id}/members`, { userId: user.id });
    expect(res.status).toBe(201);
  }
  const done = await call('manager', 'POST', `/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  doneId = done.body.id;

  privateBoard = (await call('manager', 'POST', '/boards', { name: 'Diretoria' })).body;
  const privateDone = await call('manager', 'POST', `/boards/${privateBoard.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  privateBoard.doneId = privateDone.body.id;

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
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

describe('posting and listing', () => {
  test('post → 201 with the comment, listed oldest first, one comment.created', async () => {
    const task = await newTask({ title: 'Comentada' });
    const first = await comment(task.number, { body: 'Primeiro\ncom quebra' });
    expect(first).toEqual({
      id: expect.any(String),
      author: { id: member.id, name: 'Márcio Membro' },
      body: 'Primeiro\ncom quebra',
      mentions: [],
      createdAt: expect.any(String),
      editedAt: null,
      copy: null,
      attachments: [],
    });
    const second = await comment(task.number, { body: 'Segundo' }, 'colleague');
    const page = await list(task.number);
    expect(page.items.map((c: any) => c.id)).toEqual([first.id, second.id]);
    expect(page.items[0]).toEqual(first);
    expect(page.nextCursor).toBeNull();

    const created = await eventsOf(first.id);
    expect(created.map((e) => [e.type, e.entityType])).toEqual([['comment.created', 'comment']]);
    expect(created[0]!.payload).toEqual({
      after: {
        taskId: task.id,
        authorId: member.id,
        body: 'Primeiro\ncom quebra',
        mentions: [],
        copyOfCommentId: null,
      },
    });
  });

  test('pages with limit and cursor', async () => {
    const task = await newTask({ title: 'Muitos comentários' });
    const ids: string[] = [];
    for (const n of [1, 2, 3]) ids.push((await comment(task.number, { body: `c${n}` })).id);
    const one = await list(task.number, 'member', '?limit=2');
    expect(one.items.map((c: any) => c.id)).toEqual(ids.slice(0, 2));
    const two = await list(task.number, 'member', `?limit=2&cursor=${one.nextCursor}`);
    expect(two.items.map((c: any) => c.id)).toEqual(ids.slice(2));
    expect(two.nextCursor).toBeNull();
  });

  test('mentions come back with names, in the order sent', async () => {
    const task = await newTask({ title: 'Com menções' });
    const posted = await comment(task.number, {
      body: '@Cora @Gabi olhem isso',
      mentions: [colleague.id, manager.id],
    });
    expect(posted.mentions).toEqual([
      { id: colleague.id, name: 'Cora Colega' },
      { id: manager.id, name: 'Gabi Gestora' },
    ]);
    const [event] = await eventsOf(posted.id);
    expect((event!.payload as any).after.mentions).toEqual([colleague.id, manager.id]);
  });

  test('mentioning someone who cannot see the task → 422 invalid_mention, nothing written', async () => {
    const task = await newTask({ title: 'Menção errada' });
    for (const userId of [outsider.id, stranger.id, '01J0000000000000000000000Z']) {
      const res = await call('member', 'POST', `/tasks/${task.number}/comments`, {
        body: 'oi',
        mentions: [colleague.id, userId],
      });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('invalid_mention');
      expect(res.body.error.details).toEqual({ userId });
    }
    expect((await list(task.number)).items).toEqual([]);
  });

  test.each([
    ['an empty body', { body: '' }],
    ['a body of only spaces', { body: '   ' }],
    ['a body over 20000 characters', { body: 'x'.repeat(20_001) }],
    ['the same person mentioned twice', { body: 'oi', mentions: ['A', 'A'] }],
    ['an unknown field', { body: 'oi', extra: true }],
  ])('%s → 400 validation', async (_name, body) => {
    const task = await newTask({ title: 'Inválida' });
    const res = await call('member', 'POST', `/tasks/${task.number}/comments`, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation');
  });

  test('a body of exactly 20000 characters is kept whole', async () => {
    const task = await newTask({ title: 'Longa' });
    const long = 'ç'.repeat(20_000);
    expect((await comment(task.number, { body: long })).body).toBe(long);
    expect((await list(task.number)).items[0].body).toBe(long);
  });

  test('comments of a task the actor cannot see → 404, for listing and posting', async () => {
    const task = await newTask({ title: 'Escondida' });
    await comment(task.number, { body: 'segredo' });
    for (const who of ['outsider', 'stranger'] as const) {
      expect((await call(who, 'GET', `/tasks/${task.number}/comments`)).status).toBe(404);
      const post = await call(who, 'POST', `/tasks/${task.number}/comments`, { body: 'oi' });
      expect(post.status).toBe(404);
    }
    expect((await call('member', 'GET', '/tasks/999999/comments')).status).toBe(404);
  });

  test('comments of a deleted task → 404', async () => {
    const task = await newTask({ title: 'Apagada' });
    await comment(task.number, { body: 'antes' });
    expect((await call('member', 'DELETE', `/tasks/${task.number}`)).status).toBe(204);
    expect((await call('member', 'GET', `/tasks/${task.number}/comments`)).status).toBe(404);
  });

  test('a guest reads comments but cannot post (403); nobody logged in → 401', async () => {
    const task = await newTask({ title: 'Para convidado' });
    await comment(task.number, { body: 'visível' });
    expect((await list(task.number, 'guest')).items).toHaveLength(1);
    const post = await call('guest', 'POST', `/tasks/${task.number}/comments`, { body: 'oi' });
    expect(post.status).toBe(403);
    expect((await call(null, 'GET', `/tasks/${task.number}/comments`)).status).toBe(401);
  });
});

describe('the copy to the main task', () => {
  test('alsoOnMain copies to the main task in the same transaction; both sides show copy', async () => {
    const { main, followup } = await chain('Lembretes de Agendamento');
    const posted = await comment(followup.number, {
      body: 'Teste falhou no passo 3',
      mentions: [colleague.id],
      alsoOnMain: true,
    });
    const copy = { fromTaskNumber: followup.number, toTaskNumber: main.number };
    expect(posted.copy).toEqual(copy);

    const onFollowup = (await list(followup.number)).items;
    expect(onFollowup).toEqual([posted]);
    const onMain = (await list(main.number)).items;
    expect(onMain).toEqual([
      {
        ...posted,
        id: expect.any(String),
        copy,
      },
    ]);
    expect(onMain[0].id).not.toBe(posted.id);

    const [row] = await db.select().from(taskComments).where(eq(taskComments.id, onMain[0].id));
    expect(row).toMatchObject({ taskId: main.id, copyOfCommentId: posted.id });

    const original = await eventsOf(posted.id);
    const copied = await eventsOf(onMain[0].id);
    expect(original.map((e) => e.type)).toEqual(['comment.created']);
    expect(copied.map((e) => e.type)).toEqual(['comment.created']);
    expect(original[0]!.payload).toEqual({
      copiedTo: { commentId: onMain[0].id, taskId: main.id },
      after: {
        taskId: followup.id,
        authorId: member.id,
        body: 'Teste falhou no passo 3',
        mentions: [colleague.id],
        copyOfCommentId: null,
      },
    });
    expect(copied[0]!.payload).toEqual({
      copyOf: { commentId: posted.id, taskId: followup.id },
      after: {
        taskId: main.id,
        authorId: member.id,
        body: 'Teste falhou no passo 3',
        mentions: [colleague.id],
        copyOfCommentId: posted.id,
      },
    });
    expect(copied[0]!.seq).toBeGreaterThan(original[0]!.seq);
  });

  test('alsoOnMain on a task without a main task → 422 no_main_task, nothing written', async () => {
    const task = await newTask({ title: 'Sem principal' });
    const res = await call('member', 'POST', `/tasks/${task.number}/comments`, {
      body: 'oi',
      alsoOnMain: true,
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('no_main_task');
    expect((await list(task.number)).items).toEqual([]);
  });

  test('alsoOnMain when the main task was deleted → 422 no_main_task', async () => {
    const { main, followup } = await chain('Principal some');
    expect((await call('member', 'DELETE', `/tasks/${main.number}`)).status).toBe(204);
    const res = await call('member', 'POST', `/tasks/${followup.number}/comments`, {
      body: 'oi',
      alsoOnMain: true,
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('no_main_task');
    // Without the copy, commenting still works.
    await comment(followup.number, { body: 'só aqui' });
  });

  test('copies even when the commenter cannot see the main task', async () => {
    const { main, followup } = await chain('Plano secreto', privateBoard.id, 'manager');
    // The follow-up lives on a board the member sees (in a stage of its own, so its position key
    // is free there); the main task stays on the private one.
    const stage = await call('manager', 'POST', `/boards/${board.id}/stages`, {
      name: 'Vinda de fora',
      timeBehaviour: 'not_counting',
    });
    expect(stage.status).toBe(201);
    await db
      .update(tasks)
      .set({ boardId: board.id, stageId: stage.body.id })
      .where(eq(tasks.id, followup.id));
    expect((await call('member', 'GET', `/tasks/${main.number}`)).status).toBe(404);

    const res = await call('member', 'POST', `/tasks/${followup.number}/comments`, {
      body: 'Encontrei um erro',
      alsoOnMain: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.copy).toEqual({ fromTaskNumber: followup.number, toTaskNumber: main.number });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('Plano secreto');
    expect(text).not.toContain(main.id);
    expect(text).not.toContain(privateBoard.id);

    expect((await call('member', 'GET', `/tasks/${main.number}/comments`)).status).toBe(404);
    const onMain = (await list(main.number, 'manager')).items;
    expect(onMain.map((c: any) => c.body)).toEqual(['Encontrei um erro']);
    expect(onMain[0].author).toEqual({ id: member.id, name: 'Márcio Membro' });
  });

  test('a copied comment is edited and deleted on its own side only', async () => {
    const { main, followup } = await chain('Lados separados');
    const posted = await comment(followup.number, { body: 'original', alsoOnMain: true });
    const [copy] = (await list(main.number)).items;

    const edited = await call('member', 'PATCH', `/comments/${copy.id}`, { body: 'editado' });
    expect(edited.status).toBe(200);
    expect((await list(followup.number)).items[0].body).toBe('original');
    expect((await list(main.number)).items[0].body).toBe('editado');

    expect((await call('member', 'DELETE', `/comments/${posted.id}`)).status).toBe(204);
    expect((await list(followup.number)).items).toEqual([]);
    // The copy stays on the main task, now standing alone (spec §28).
    const [still] = (await list(main.number)).items;
    expect(still.body).toBe('editado');
    expect(still.copy).toBeNull();

    // With the copy gone, the original no longer says it is also on the main task.
    const again = await comment(followup.number, { body: 'de novo', alsoOnMain: true });
    const copyId = (await list(main.number)).items.at(-1).id;
    expect((await call('member', 'DELETE', `/comments/${copyId}`)).status).toBe(204);
    expect((await list(followup.number)).items.find((c: any) => c.id === again.id).copy).toBeNull();
  });
});

describe('editing and deleting', () => {
  test('the author edits body and mentions → 200, editedAt set, one comment.edited', async () => {
    const task = await newTask({ title: 'Editável' });
    const posted = await comment(task.number, { body: 'antes', mentions: [colleague.id] });
    t.clock.advance(60_000);
    const res = await call('member', 'PATCH', `/comments/${posted.id}`, {
      body: 'depois',
      mentions: [],
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ...posted,
      body: 'depois',
      mentions: [],
      editedAt: t.clock.now().toISOString(),
    });
    expect((await list(task.number)).items).toEqual([res.body]);
    const edited = (await eventsOf(posted.id)).filter((e) => e.type === 'comment.edited');
    expect(edited.map((e) => e.payload)).toEqual([
      {
        taskId: task.id,
        before: { body: 'antes', mentions: [colleague.id] },
        after: { body: 'depois', mentions: [] },
      },
    ]);
    t.clock.reset();
  });

  test('an edit that changes nothing writes no event and keeps editedAt', async () => {
    const task = await newTask({ title: 'Igual' });
    const posted = await comment(task.number, { body: 'mesmo' });
    const res = await call('member', 'PATCH', `/comments/${posted.id}`, { body: 'mesmo' });
    expect(res.status).toBe(200);
    expect(res.body.editedAt).toBeNull();
    expect((await eventsOf(posted.id)).map((e) => e.type)).toEqual(['comment.created']);
  });

  test('editing with mentions of someone who cannot see the task → 422 invalid_mention', async () => {
    const task = await newTask({ title: 'Edição com menção' });
    const posted = await comment(task.number, { body: 'oi' });
    const res = await call('member', 'PATCH', `/comments/${posted.id}`, {
      mentions: [outsider.id],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('invalid_mention');
  });

  test('an empty PATCH → 400', async () => {
    const task = await newTask({ title: 'Patch vazio' });
    const posted = await comment(task.number, { body: 'oi' });
    expect((await call('member', 'PATCH', `/comments/${posted.id}`, {})).status).toBe(400);
  });

  test('edit by someone who is not the author → 403 (admins too)', async () => {
    const task = await newTask({ title: 'De outro' });
    const posted = await comment(task.number, { body: 'meu' });
    for (const who of ['colleague', 'manager', 'admin'] as const) {
      const res = await call(who, 'PATCH', `/comments/${posted.id}`, { body: 'seu' });
      expect(res.status).toBe(403);
    }
    expect((await list(task.number)).items[0].body).toBe('meu');
  });

  test('delete by the author → 204, hidden from the list, one comment.deleted', async () => {
    const task = await newTask({ title: 'Apagar comentário' });
    const keep = await comment(task.number, { body: 'fica' });
    const gone = await comment(task.number, { body: 'sai' });
    expect((await call('member', 'DELETE', `/comments/${gone.id}`)).status).toBe(204);
    expect((await list(task.number)).items.map((c: any) => c.id)).toEqual([keep.id]);
    const deleted = (await eventsOf(gone.id)).filter((e) => e.type === 'comment.deleted');
    expect(deleted.map((e) => e.payload)).toEqual([{ taskId: task.id }]);
    expect(await db.select().from(taskComments).where(eq(taskComments.id, gone.id))).toEqual([]);
    // Gone is gone: editing or deleting it again finds nothing.
    expect((await call('member', 'DELETE', `/comments/${gone.id}`)).status).toBe(404);
    expect((await call('member', 'PATCH', `/comments/${gone.id}`, { body: 'x' })).status).toBe(404);
  });

  test('an admin deletes anyone’s comment; another member cannot (403)', async () => {
    const task = await newTask({ title: 'Moderação' });
    const posted = await comment(task.number, { body: 'polêmico' });
    expect((await call('colleague', 'DELETE', `/comments/${posted.id}`)).status).toBe(403);
    expect((await call('manager', 'DELETE', `/comments/${posted.id}`)).status).toBe(403);
    expect((await call('admin', 'DELETE', `/comments/${posted.id}`)).status).toBe(204);
  });

  test('a comment of a task the actor cannot see → 404 for edit and delete', async () => {
    const task = await newTask({ title: 'Invisível' });
    const posted = await comment(task.number, { body: 'oi' });
    for (const who of ['outsider', 'stranger'] as const) {
      expect((await call(who, 'PATCH', `/comments/${posted.id}`, { body: 'x' })).status).toBe(404);
      expect((await call(who, 'DELETE', `/comments/${posted.id}`)).status).toBe(404);
    }
    expect((await call('member', 'DELETE', '/comments/01J0000000000000000000000Z')).status).toBe(
      404,
    );
  });

  test('the comments of a deleted task cannot be edited (404)', async () => {
    const task = await newTask({ title: 'Tarefa vai embora' });
    const posted = await comment(task.number, { body: 'oi' });
    expect((await call('member', 'DELETE', `/tasks/${task.number}`)).status).toBe(204);
    expect((await call('member', 'PATCH', `/comments/${posted.id}`, { body: 'x' })).status).toBe(
      404,
    );
  });
});

describe('the comment count on the task', () => {
  test('a task answers how many comments it has, without the deleted ones', async () => {
    const task = await newTask({ title: 'Tarefa com conversa' });
    expect(task.commentCount).toBe(0);
    await comment(task.number, { body: 'primeiro' });
    const second = await comment(task.number, { body: 'segundo' });
    await comment(task.number, { body: 'terceiro' });
    expect((await call('member', 'DELETE', `/comments/${second.id}`)).status).toBe(204);

    const one = await call('member', 'GET', `/tasks/${task.number}`);
    expect(one.body.commentCount).toBe(2);
    const listed = await call('member', 'GET', `/tasks?boardId=${board.id}&limit=100`);
    const onBoard = listed.body.items.find((item: any) => item.number === task.number);
    expect(onBoard.commentCount).toBe(2);
  });
});

describe('the API document', () => {
  test('lists the comment routes', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/tasks/{number}/comments'] ?? {}).sort()).toEqual([
      'get',
      'post',
    ]);
    expect(Object.keys(doc.paths['/api/v1/comments/{id}'] ?? {}).sort()).toEqual([
      'delete',
      'patch',
    ]);
    const listed = JSON.stringify(doc.paths['/api/v1/tasks/{number}/comments'].get.responses);
    for (const field of ['author', 'mentions', 'copy', 'fromTaskNumber', 'attachments']) {
      expect(listed).toContain(field);
    }
    const body = JSON.stringify(doc.paths['/api/v1/tasks/{number}/comments'].post.requestBody);
    expect(body).toContain('alsoOnMain');
  });
});
