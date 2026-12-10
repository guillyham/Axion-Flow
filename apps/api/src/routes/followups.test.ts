// Delivery 1, task A2: chained follow-ups. Delivering a task never creates the next follow-up by
// itself: the move answers `nextFollowup` and the person asks for it with POST /followups/:id/create.
import { boardMembers, events, tasks, taskTypes, users, type Db } from '@rr/db';
import { type StoredEvent } from '@rr/shared';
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
let outsider: TestUser;
const cookies = {} as Record<'admin' | 'manager' | 'member' | 'guest' | 'outsider', string>;
type Who = keyof typeof cookies;

let board: any;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;
let backlogId: string;
let doingId: string;
let doneId: string;
const types = {} as Record<'dev' | 'revisao' | 'teste' | 'semSigla' | 'avulsa', string>;

type Reply = { status: number; body: any };

async function call(
  who: Who | null,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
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

async function taskCount(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(tasks);
  return row!.n;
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
  const res = await call(who, 'POST', '/tasks', { boardId: board.id, projectId, ...body });
  expect(res.status).toBe(201);
  return res.body;
}

async function move(number: number, stageId: string, who: Who = 'member'): Promise<any> {
  const res = await call(who, 'POST', `/tasks/${number}/move`, { stageId });
  expect(res.status).toBe(200);
  return res.body;
}

/** A dev task with Revisão (60 min) then Teste (no limit). */
async function chained(title: string, assigneeIds: string[] = []): Promise<any> {
  return newTask({
    title,
    assigneeIds,
    typeId: types.dev,
    followups: [{ typeId: types.revisao, maxDurationMinutes: 60 }, { typeId: types.teste }],
  });
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  projectId = await createTestProject(db, admin);
  manager = await createTestUser(db, admin, { role: 'manager', name: 'Gabi Gestora' });
  guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Fábio de Fora' });
  for (const [who, user] of Object.entries({ admin, manager, member, guest, outsider })) {
    cookies[who as Who] = await loginAs(app, user);
  }

  board = (await call('manager', 'POST', '/boards', { name: 'Produto' })).body;
  backlogId = board.stages[0].id;
  for (const user of [member, guest]) {
    const res = await call('manager', 'POST', `/boards/${board.id}/members`, { userId: user.id });
    expect(res.status).toBe(201);
  }
  const stage = async (name: string, timeBehaviour: string) => {
    const res = await call('manager', 'POST', `/boards/${board.id}/stages`, {
      name,
      timeBehaviour,
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  doingId = await stage('Fazendo', 'counting');
  doneId = await stage('Entregue', 'done');

  const companyId = admin.companyId;
  const typeRow = async (name: string, shortName: string | null, isChainable: boolean) => {
    const [row] = await db
      .insert(taskTypes)
      .values({ companyId, name, shortName, isChainable })
      .returning();
    return row!.id;
  };
  types.dev = await typeRow('Desenvolvimento', 'dev', false);
  types.revisao = await typeRow('Revisão', 'Revisão', true);
  types.teste = await typeRow('Teste', 'TESTE', true);
  types.semSigla = await typeRow('Homologação', null, true);
  types.avulsa = await typeRow('Avulsa', 'AV', false);
});

afterAll(async () => {
  await t.close();
});

describe('the chain on create', () => {
  test('a follow-up keeps the title and duration chosen when its main task was created', async () => {
    const main = await newTask({
      title: 'Main task',
      followups: [{ typeId: types.revisao }],
      followupDetails: [{ typeId: types.revisao, title: 'Review the API', maxDurationMinutes: 95 }],
    });
    const moved = await move(main.number, doneId);
    expect(moved.nextFollowup.title).toBe('Review the API');
    const created = await call('member', 'POST', `/followups/${main.chain.followups[0].id}/create`);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ title: 'Review the API', estimateMinutes: 95 });
    const event = (await eventsOf(main.id)).find((entry) => entry.type === 'task.created');
    expect((event!.payload as any).after.followups[0]).toMatchObject({
      title: 'Review the API',
      maxDurationMinutes: 95,
    });
  });

  test('a follow-up whose title was not changed gets the generated title, with the main task number', async () => {
    const main = await newTask({
      title: 'Checkout com cupom',
      followups: [{ typeId: types.revisao }],
      followupDetails: [{ typeId: types.revisao, maxDurationMinutes: 45 }],
    });

    const moved = await move(main.number, doneId);

    expect(moved.nextFollowup.title).toBe(`[REVISÃO] ${main.number} - Checkout com cupom`);
    const created = await call('member', 'POST', `/followups/${main.chain.followups[0].id}/create`);
    expect(created.body).toMatchObject({
      title: `[REVISÃO] ${main.number} - Checkout com cupom`,
      estimateMinutes: 45,
    });
  });

  test('a task without follow-ups has an empty chain', async () => {
    const task = await newTask({ title: 'Sozinha' });
    expect(task.chain).toEqual({ main: null, followups: [], isEnabled: true });
  });

  test('create with Revisão + Teste → two pending follow-ups, in order', async () => {
    const task = await chained('Melhorias em Desconto');
    expect(task.chain.main).toBeNull();
    expect(task.chain.followups).toEqual([
      {
        id: expect.any(String),
        round: 1,
        position: 0,
        typeId: types.revisao,
        typeName: 'Revisão',
        maxDurationMinutes: 60,
        isOngoing: false,
        task: null,
      },
      {
        id: expect.any(String),
        round: 1,
        position: 1,
        typeId: types.teste,
        typeName: 'Teste',
        maxDurationMinutes: null,
        isOngoing: false,
        task: null,
      },
    ]);
    const got = await call('member', 'GET', `/tasks/${task.number}`);
    expect(got.body.chain).toEqual(task.chain);
    const created = (await eventsOf(task.id)).find((e) => e.type === 'task.created')!;
    expect((created.payload as any).after.followups).toEqual([
      { id: task.chain.followups[0].id, typeId: types.revisao, maxDurationMinutes: 60 },
      { id: task.chain.followups[1].id, typeId: types.teste, maxDurationMinutes: null },
    ]);
  });

  test('a non-chainable type in followups → 422 invalid_followup, nothing created', async () => {
    const before = await taskCount();
    const res = await call('member', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Errada',
      followups: [{ typeId: types.revisao }, { typeId: types.avulsa }],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('invalid_followup');
    expect(res.body.error.details).toEqual({ typeId: types.avulsa });
    expect(await taskCount()).toBe(before);
  });

  test('an unknown type in followups → 422 invalid_followup', async () => {
    const res = await call('member', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Errada',
      followups: [{ typeId: '01J0000000000000000000000Z' }],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('invalid_followup');
  });

  test.each([
    ['the same type twice', [{ typeId: 'A' }, { typeId: 'A' }]],
    ['more than five', Array.from({ length: 6 }, (_, i) => ({ typeId: `T${i}` }))],
    ['a zero duration', [{ typeId: 'A', maxDurationMinutes: 0 }]],
  ])('%s → 400 validation', async (_name, list) => {
    const ids = new Map<string, string>();
    const followups = (list as { typeId: string; maxDurationMinutes?: number }[]).map((f) => {
      if (!ids.has(f.typeId))
        ids.set(f.typeId, `01J00000000000000000000${String(ids.size).padStart(3, '0')}`);
      return { ...f, typeId: ids.get(f.typeId)! };
    });
    const res = await call('member', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Errada',
      followups,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation');
  });
});

describe('delivering and the prompt', () => {
  test('the whole chain: deliver → prompt → create → deliver → prompt', async () => {
    // The member later reopens it, which now requires being assigned to the task.
    const main = await chained('Melhorias em Lembretes de Agendamento', [member.id]);
    const [revisao, teste] = main.chain.followups;

    // Into a stage that is not `done`: no prompt.
    expect((await move(main.number, doingId)).nextFollowup).toBeNull();

    // Delivered: the prompt, and nothing is created.
    const before = await taskCount();
    const delivered = await move(main.number, doneId);
    expect(delivered.nextFollowup).toEqual({
      id: revisao.id,
      title: `[REVISÃO] ${main.number} - Melhorias em Lembretes de Agendamento`,
      typeName: 'Revisão',
    });
    expect(await taskCount()).toBe(before);

    // "Criar": the follow-up, in the Backlog, unassigned, with its main task.
    const res = await call('member', 'POST', `/followups/${revisao.id}/create`);
    expect(res.status).toBe(201);
    const review = res.body;
    expect(review).toMatchObject({
      title: `[REVISÃO] ${main.number} - Melhorias em Lembretes de Agendamento`,
      boardId: board.id,
      stageId: backlogId,
      typeId: types.revisao,
      assignees: [],
      flags: [],
    });
    expect(review.chain.main).toEqual({
      number: main.number,
      title: 'Melhorias em Lembretes de Agendamento',
      stageName: 'Entregue',
      isDone: true,
      assignees: [{ id: member.id, name: member.name }],
    });
    expect(review.chain.followups.map((f: any) => f.task?.number ?? null)).toEqual([
      review.number,
      null,
    ]);
    const [row] = await db.select().from(tasks).where(eq(tasks.id, review.id));
    expect(row!.mainTaskId).toBe(main.id);
    expect((await eventsOf(review.id)).map((e) => [e.type, e.payload])).toEqual([
      [
        'task.created',
        expect.objectContaining({ after: expect.objectContaining({ mainTaskId: main.id }) }),
      ],
      [
        'followup.created',
        {
          followupId: revisao.id,
          mainTaskId: main.id,
          position: 0,
          round: 1,
          typeId: types.revisao,
        },
      ],
    ]);

    // The main task's chain now shows it.
    const mainNow = (await call('member', 'GET', `/tasks/${main.number}`)).body;
    expect(mainNow.chain.followups[0].task).toEqual({
      number: review.number,
      title: review.title,
      stageName: 'Backlog',
      isDone: false,
      assignees: [],
    });

    // Moving the main task out of done and back: Revisão exists, so a new round of the chain is
    // offered (spec §22, chain rounds; followup-rounds.test.ts covers them).
    await move(main.number, doingId);
    const again = (await move(main.number, doneId)).nextFollowup;
    expect(again.id).not.toBe(revisao.id);
    expect(again.typeName).toBe('Revisão');

    // Delivering Revisão asks for Teste (sequential).
    const reviewed = await move(review.number, doneId);
    expect(reviewed.nextFollowup).toEqual({
      id: teste.id,
      title: `[TESTE] ${main.number} - Melhorias em Lembretes de Agendamento`,
      typeName: 'Teste',
    });
    const test2 = await call('member', 'POST', `/followups/${teste.id}/create`);
    expect(test2.status).toBe(201);
    expect(test2.body.chain.main.number).toBe(main.number);

    // Delivering the last follow-up: nothing comes after it.
    expect((await move(test2.body.number, doneId)).nextFollowup).toBeNull();
  });

  test('moving within the done stage is not a delivery', async () => {
    const main = await chained('Dentro do entregue');
    expect((await move(main.number, doneId)).nextFollowup).not.toBeNull();
    const res = await call('member', 'POST', `/tasks/${main.number}/move`, { stageId: doneId });
    expect(res.status).toBe(200);
    expect(res.body.nextFollowup).toBeNull();
  });

  test('a task without a chain: nextFollowup null on delivery', async () => {
    const task = await newTask({ title: 'Sem cadeia' });
    expect((await move(task.number, doneId)).nextFollowup).toBeNull();
  });

  test('creating the same follow-up twice → 409 already_created', async () => {
    const main = await chained('Duas vezes');
    await move(main.number, doneId);
    const id = main.chain.followups[0].id;
    const [first, second] = await Promise.all([
      call('member', 'POST', `/followups/${id}/create`),
      call('manager', 'POST', `/followups/${id}/create`),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const loser = first.status === 409 ? first : second;
    expect(loser.body.error.code).toBe('already_created');
    const again = await call('member', 'POST', `/followups/${id}/create`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('already_created');
    const made = await db.select().from(tasks).where(eq(tasks.mainTaskId, main.id));
    expect(made).toHaveLength(1);
  });

  test('a later follow-up cannot be created before the one before it → 409 conflict', async () => {
    const main = await chained('Fora de ordem');
    const res = await call('member', 'POST', `/followups/${main.chain.followups[1].id}/create`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('conflict');
  });

  test('a follow-up takes its chain step’s maximum duration as its estimate', async () => {
    const main = await chained('Com duração');
    await move(main.number, doneId);

    const res = await call('member', 'POST', `/followups/${main.chain.followups[0].id}/create`);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ estimateMinutes: 60, isOngoing: false });
  });

  test('a pending follow-up stays creatable later (Agora não)', async () => {
    const main = await chained('Agora não', [member.id]);
    await move(main.number, doneId);
    await move(main.number, doingId);
    const res = await call('admin', 'POST', `/followups/${main.chain.followups[0].id}/create`);
    expect(res.status).toBe(201);
  });

  test('a type without a short name uses its name in capitals', async () => {
    const main = await newTask({ title: 'Sem sigla', followups: [{ typeId: types.semSigla }] });
    const delivered = await move(main.number, doneId);
    expect(delivered.nextFollowup.title).toBe(`[HOMOLOGAÇÃO] ${main.number} - Sem sigla`);
  });

  test('the main task deleted: its follow-ups stand alone and the chain goes with it', async () => {
    const main = await chained('Principal apagada');
    await move(main.number, doneId);
    const review = (await call('member', 'POST', `/followups/${main.chain.followups[0].id}/create`))
      .body;

    expect((await call('member', 'DELETE', `/tasks/${main.number}`)).status).toBe(204);

    const got = (await call('member', 'GET', `/tasks/${review.number}`)).body;
    expect(got.chain).toEqual({ main: null, followups: [], isEnabled: true });
    const delivered = await move(review.number, doneId);
    expect(delivered.nextFollowup).toBeNull();
    const res = await call('member', 'POST', `/followups/${main.chain.followups[1].id}/create`);
    expect(res.status).toBe(404);
  });
});

describe('who may create a follow-up', () => {
  test('without login → 401', async () => {
    const res = await call(null, 'POST', '/followups/01J0000000000000000000000Z/create');
    expect(res.status).toBe(401);
  });

  test('someone who cannot see the task → 404; unknown id → 404', async () => {
    const main = await chained('Escondida');
    await move(main.number, doneId);
    const res = await call('outsider', 'POST', `/followups/${main.chain.followups[0].id}/create`);
    expect(res.status).toBe(404);
    const unknown = await call('member', 'POST', '/followups/01J0000000000000000000000Z/create');
    expect(unknown.status).toBe(404);
  });

  test('a guest → 403', async () => {
    const main = await chained('Convidado');
    await move(main.number, doneId);
    const res = await call('guest', 'POST', `/followups/${main.chain.followups[0].id}/create`);
    expect(res.status).toBe(403);
  });
});

// Owner, 2026-12-03: a step of a plain chain (Tarefas seguintes) gets a planned person, as the
// steps a cross-board rule creates do; whoever creates the step's task assigns them.
describe('the person planned for a step', () => {
  const plan = (who: Who, followupId: string, userId: string | null) =>
    call(who, 'PUT', `/followups/${followupId}/planned-assignee`, { userId });

  test('is set and cleared; the chain shows them and the main task’s Registro says so', async () => {
    const main = await chained('Com pessoa na revisão');
    const step = main.chain.followups[0];

    expect((await plan('member', step.id, member.id)).status).toBe(204);
    const planned = (await call('member', 'GET', `/tasks/${main.number}`)).body;
    expect(planned.chain.followups[0].plannedAssignee).toMatchObject({
      id: member.id,
      name: member.name,
    });
    expect(planned.chain.followups[1].plannedAssignee).toBeUndefined();
    expect((await plan('member', step.id, null)).status).toBe(204);
    const cleared = (await call('member', 'GET', `/tasks/${main.number}`)).body;
    expect(cleared.chain.followups[0].plannedAssignee).toBeUndefined();

    const changes = (await eventsOf(main.id))
      .filter((event) => event.type === 'followup.planned_assignee_set')
      .map((event) => event.payload);
    expect(changes).toEqual([
      { followupId: step.id, typeId: types.revisao, before: null, after: member.id },
      { followupId: step.id, typeId: types.revisao, before: member.id, after: null },
    ]);
  });

  test('creating the step’s task assigns the person planned', async () => {
    const main = await chained('Revisão já tem dono');
    const step = main.chain.followups[0];
    await plan('member', step.id, admin.id);

    const created = await call('member', 'POST', `/followups/${step.id}/create`);

    expect(created.status).toBe(201);
    expect(created.body.assignees.map((person: { id: string }) => person.id)).toEqual([admin.id]);
    const mainAfter = (await call('member', 'GET', `/tasks/${main.number}`)).body;
    expect(mainAfter.chain.followups[0].task.assignees).toEqual([
      { id: admin.id, name: admin.name },
    ]);
  });

  test('someone who left the board since is left out, and the new task’s Registro says so', async () => {
    const main = await chained('Pessoa saiu do quadro');
    const step = main.chain.followups[0];
    const leaving = await createTestUser(db, admin, { role: 'member', name: 'Lia Saiu' });
    await call('manager', 'POST', `/boards/${board.id}/members`, { userId: leaving.id });
    await plan('member', step.id, leaving.id);
    await db.delete(boardMembers).where(eq(boardMembers.userId, leaving.id));

    const created = await call('member', 'POST', `/followups/${step.id}/create`);

    expect(created.status).toBe(201);
    expect(created.body.assignees).toEqual([]);
    const skipped = (await eventsOf(created.body.id))
      .filter((event) => event.type === 'task.planned_assignee_skipped')
      .map((event) => event.payload);
    expect(skipped).toEqual([{ taskTypeId: types.revisao, userId: leaving.id }]);
  });

  test('only someone who may be assigned on the board, never a bot', async () => {
    const main = await chained('Pessoa de fora');
    const step = main.chain.followups[0];
    const bot = await createTestUser(db, admin, { role: 'member', name: 'Robô' });
    await db.update(users).set({ isBot: true }).where(eq(users.id, bot.id));
    await call('manager', 'POST', `/boards/${board.id}/members`, { userId: bot.id });

    const notOnBoard = await plan('member', step.id, outsider.id);
    const aBot = await plan('member', step.id, bot.id);

    expect(notOnBoard.status).toBe(422);
    expect(notOnBoard.body.error.code).toBe('invalid_assignee');
    expect(aBot.body.error.code).toBe('invalid_assignee');
  });

  test('whoever may not edit the main task may not plan; a stranger gets 404', async () => {
    const main = await chained('Só quem edita');
    const step = main.chain.followups[0];

    expect((await plan('guest', step.id, member.id)).status).toBe(403);
    expect((await plan('outsider', step.id, member.id)).status).toBe(404);
  });

  test('a step already created shows its real assignees, and its plan no longer changes', async () => {
    const main = await chained('Já criada');
    const step = main.chain.followups[0];
    await call('member', 'POST', `/followups/${step.id}/create`);

    const refused = await plan('member', step.id, member.id);

    const read = (await call('member', 'GET', `/tasks/${main.number}`)).body;
    expect(read.chain.followups[0].task.assignees).toEqual([]);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('already_created');
  });
});

describe('the API document', () => {
  test('lists POST /followups/{id}/create and the chain fields', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/followups/{id}/create'] ?? {})).toEqual(['post']);
    const task = JSON.stringify(doc.paths['/api/v1/tasks/{number}'].get.responses['200']);
    expect(task).toContain('chain');
    const moved = JSON.stringify(doc.paths['/api/v1/tasks/{number}/move'].post.responses['200']);
    expect(moved).toContain('nextFollowup');
    const create = JSON.stringify(doc.paths['/api/v1/tasks'].post.requestBody);
    expect(create).toContain('followups');
  });
});
