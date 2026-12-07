import { boardMembers, boardStages, events, taskCounters, tasks, type Db } from '@rr/db';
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

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

test('a stale task save returns 409 with the saved values and leaves both texts available', async () => {
  const created = await call('manager', 'POST', '/tasks', {
    boardId: board.id,
    projectId,
    title: 'Original',
  });
  expect(created.status).toBe(201);
  const version = created.body.version;
  expect(typeof version).toBe('string');
  const first = await call('manager', 'PATCH', `/tasks/${created.body.number}`, {
    title: 'First person',
    expectedVersion: version,
  });
  expect(first.status).toBe(200);
  const stale = await call('member', 'PATCH', `/tasks/${created.body.number}`, {
    title: 'Second person',
    expectedVersion: version,
  });
  expect(stale.status).toBe(409);
  expect(stale.body.error.details.current).toMatchObject({
    title: 'First person',
    version: first.body.version,
  });
  const read = await call('manager', 'GET', `/tasks/${created.body.number}`);
  expect(read.body.title).toBe('First person');
});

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
/** `cookie` header values. */
const cookies = {} as Record<
  'admin' | 'manager' | 'member' | 'guest' | 'outsider' | 'otherAdmin',
  string
>;
type Who = keyof typeof cookies;
type Caller = Who | { bearer: string } | null;

/** The board most tests use: created by the manager, with the member and the guest on it. */
let board: any;
let backlog: any;
let doing: any;
let done: any;
/** Every task belongs to a project: one in the main company, one in the other. */
let projectId: string;
let otherProjectId: string;

type Reply = { status: number; body: any };

async function call(
  who: Caller,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const headers: Record<string, string> =
    who === null
      ? {}
      : typeof who === 'string'
        ? { cookie: cookies[who] }
        : { authorization: `Bearer ${who.bearer}` };
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers,
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function eventCount(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(events);
  return row!.n;
}

/** Runs `fn` and checks how many events it added to the history. */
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

async function lastEventOf(entityId: string): Promise<StoredEvent> {
  return (await eventsOf(entityId)).at(-1)!;
}

/** Every item of a list, read page by page. */
async function listAll(who: Caller, path: string, limit = 100): Promise<any[]> {
  const items: any[] = [];
  let cursor: string | null = null;
  do {
    const sep = path.includes('?') ? '&' : '?';
    const query: string = `${sep}limit=${limit}` + (cursor ? `&cursor=${cursor}` : '');
    const { status, body } = await call(who, 'GET', path + query);
    expect(status).toBe(200);
    expect(body.items.length).toBeLessThanOrEqual(limit);
    items.push(...body.items);
    cursor = body.nextCursor;
  } while (cursor);
  return items;
}

async function newBoard(name: string, who: Caller = 'manager', extra: object = {}): Promise<any> {
  const { status, body } = await call(who, 'POST', '/boards', { name, ...extra });
  expect(status).toBe(201);
  return body;
}

async function newStage(boardId: string, body: object, who: Caller = 'manager'): Promise<any> {
  const res = await call(who, 'POST', `/boards/${boardId}/stages`, body);
  expect(res.status).toBe(201);
  return res.body;
}

/** The project a caller's new tasks go to: the one in the caller's own company. */
function projectFor(who: Caller): string {
  return who === 'otherAdmin' ? otherProjectId : projectId;
}

async function newTask(body: object, who: Caller = 'member'): Promise<any> {
  const res = await call(who, 'POST', '/tasks', { projectId: projectFor(who), ...body });
  expect(res.status).toBe(201);
  return res.body;
}

async function stagesOf(boardId: string, who: Caller = 'admin'): Promise<any[]> {
  const { status, body } = await call(who, 'GET', `/boards/${boardId}`);
  expect(status).toBe(200);
  return body.stages;
}

/** The numbers of a stage's tasks, in order. */
async function numbersIn(stageId: string): Promise<number[]> {
  return (await listAll('admin', `/tasks?stageId=${stageId}`)).map((task) => task.number);
}

async function serviceToken(scopes: string[]): Promise<string> {
  const { status, body } = await call('admin', 'POST', '/api-tokens', {
    kind: 'service',
    name: 'Integração',
    scopes,
  });
  expect(status).toBe(201);
  return body.token;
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

  // Rules for the guard tests. They look at the title, so the other tests are left alone.
  t.guards.register('task.create', async (_tx, _ctx, subject) =>
    (subject as { title: string }).title.includes('[bloquear]')
      ? { kind: 'block', ruleId: 'regra-changelog', message: 'Falta o changelog 📝' }
      : { kind: 'allow' },
  );
  t.guards.register('task.move', async (_tx, _ctx, subject) => {
    const { task } = subject as { task: { title: string } };
    if (task.title.includes('[não mover]')) {
      return {
        kind: 'block',
        ruleId: 'regra-trava',
        message: 'Esta tarefa não pode mudar de etapa',
      };
    }
    if (task.title.includes('[avisar]')) {
      return { kind: 'flag', ruleId: 'regra-aviso', message: 'Falta estimativa' };
    }
    return { kind: 'allow' };
  });

  board = await newBoard('Produto');
  for (const user of [member, guest]) {
    const { status } = await call('manager', 'POST', `/boards/${board.id}/members`, {
      userId: user.id,
    });
    expect(status).toBe(201);
  }
  backlog = board.stages[0];
  doing = await newStage(board.id, { name: 'Trabalhando', timeBehaviour: 'counting' });
  done = await newStage(board.id, { name: 'Concluído', timeBehaviour: 'done' });
  projectId = await createTestProject(db, admin);
  otherProjectId = await createTestProject(db, otherAdmin);
});

afterAll(async () => {
  await t.close();
});

describe('login is required', () => {
  test.each([
    ['GET', '/boards'],
    ['POST', '/boards'],
    ['GET', `/boards/${newId()}`],
    ['POST', `/boards/${newId()}/members`],
    ['POST', `/boards/${newId()}/stages`],
    ['PATCH', `/stages/${newId()}`],
    ['DELETE', `/stages/${newId()}`],
    ['GET', '/tasks'],
    ['POST', '/tasks'],
    ['GET', '/tasks/1'],
    ['PATCH', '/tasks/1'],
    ['POST', '/tasks/1/move'],
    ['DELETE', '/tasks/1'],
    ['GET', '/task-types'],
  ] as const)('%s %s without credentials → 401, even with a bad body', async (method, path) => {
    const noBody = method === 'GET' || method === 'DELETE';
    const { status, body } = await call(null, method, path, noBody ? undefined : {});
    expect(status).toBe(401);
    expect(body.error.code).toBe('unauthenticated');
  });
});

describe('boards', () => {
  test('creating a board makes the creator its admin and gives it a fixed Backlog', async () => {
    const created = await writing(3, () => newBoard('Atendimento – suporte 🚀'));

    expect(created.id).toMatch(ULID);
    expect(created).toMatchObject({ name: 'Atendimento – suporte 🚀', teamIds: [] });
    expect(created.members).toEqual([{ userId: manager.id, isAdmin: true }]);
    expect(created.stages).toHaveLength(1);
    const [stage] = created.stages;
    expect(stage.id).toMatch(ULID);
    expect(stage).toMatchObject({
      boardId: created.id,
      name: 'Backlog',
      timeBehaviour: 'not_counting',
      isFixed: true,
    });

    // One command, one transaction: three events on the board, each its own.
    const history = await eventsOf(created.id);
    expect(history.map((event) => event.type)).toEqual([
      'board.created',
      'board.member_added',
      'board.stage_created',
    ]);
    expect(history[0]!.payload).toEqual({
      after: {
        name: 'Atendimento – suporte 🚀',
        isLocked: false,
        isSprint: false,
        sprintStartsOn: null,
        sprintEndsOn: null,
      },
    });
    expect(history[1]!.payload).toEqual({ after: { userId: manager.id, isAdmin: true } });
    expect(history[2]!.payload).toEqual({
      stageId: stage.id,
      after: {
        name: 'Backlog',
        position: stage.position,
        timeBehaviour: 'not_counting',
        isAborted: false,
        isFixed: true,
      },
    });
    expect(history.every((event) => event.actorId === manager.id)).toBe(true);

    // The board as created is the board as read, plus what "Copiar automações de" copied.
    const { automationCopy, ...board } = created;
    expect(automationCopy).toBeNull();
    const read = await call('manager', 'GET', `/boards/${created.id}`);
    expect(read.status).toBe(200);
    expect(read.body).toEqual(board);
  });

  test('members and guests cannot create boards; a bad body is a 400', async () => {
    await writing(0, async () => {
      for (const who of ['member', 'guest'] as const) {
        const { status, body } = await call(who, 'POST', '/boards', { name: 'Não pode' });
        expect(status).toBe(403);
        expect(body.error.code).toBe('forbidden');
      }
      expect((await call('manager', 'POST', '/boards', { name: '  ' })).status).toBe(400);
      expect((await call('manager', 'POST', '/boards', { name: 'X', cor: 'azul' })).status).toBe(
        400,
      );
    });
  });

  test('a board created by a service token has a Backlog and no members', async () => {
    const token = await serviceToken(['read:all', 'write:all']);
    const created = await writing(2, () => newBoard('Da integração', { bearer: token }));
    expect(created.members).toEqual([]);
    expect(created.stages.map((stage: any) => stage.name)).toEqual(['Backlog']);

    const readOnly = await serviceToken(['read:all']);
    expect((await call({ bearer: readOnly }, 'POST', '/boards', { name: 'Não' })).status).toBe(403);
    expect((await call({ bearer: readOnly }, 'GET', `/boards/${created.id}`)).status).toBe(200);
  });

  test('the list holds only the boards the caller can see, by name, in pages', async () => {
    const names = ['Zebra', 'ação', 'Beta'];
    const mine = [];
    for (const name of names) mine.push(await newBoard(name, 'manager'));
    const adminOnly = await newBoard('Só da Ana', 'admin');

    const forAdmin = await listAll('admin', '/boards', 2);
    const adminIds = forAdmin.map((b) => b.id);
    expect(new Set(adminIds).size).toBe(adminIds.length);
    for (const b of [...mine, adminOnly, board]) expect(adminIds).toContain(b.id);
    // By name under the table collation: accents and case do not matter.
    const sortedNames = forAdmin.map((b) => b.name);
    expect(sortedNames.indexOf('ação')).toBeLessThan(sortedNames.indexOf('Beta'));
    expect(sortedNames.indexOf('Beta')).toBeLessThan(sortedNames.indexOf('Zebra'));
    expect(forAdmin[0]).not.toHaveProperty('stages');

    const forManager = (await listAll('manager', '/boards')).map((b) => b.id);
    for (const b of mine) expect(forManager).toContain(b.id);
    expect(forManager).not.toContain(adminOnly.id);

    expect((await listAll('member', '/boards')).map((b) => b.id)).toEqual([board.id]);
    expect((await listAll('guest', '/boards')).map((b) => b.id)).toEqual([board.id]);
    expect(await listAll('outsider', '/boards')).toEqual([]);
    expect(await listAll('otherAdmin', '/boards')).toEqual([]);
  });

  test('a board nobody showed you is a 404, like one that does not exist', async () => {
    const hidden = await call('outsider', 'GET', `/boards/${board.id}`);
    const foreign = await call('otherAdmin', 'GET', `/boards/${board.id}`);
    const missing = await call('outsider', 'GET', `/boards/${newId()}`);
    expect(hidden.status).toBe(404);
    expect(hidden.body).toEqual(missing.body);
    expect(foreign.body).toEqual(missing.body);
    expect((await call('guest', 'GET', `/boards/${board.id}`)).status).toBe(200);
  });

  test('a board of a team is seen by the people of the team', async () => {
    const team = (await call('manager', 'POST', '/teams', { name: 'Time do quadro' })).body;
    await call('manager', 'POST', `/teams/${team.id}/members`, { userId: outsider.id });
    const created = await newBoard('Do time', 'manager', { teamIds: [team.id] });
    expect(created.teamIds).toEqual([team.id]);
    expect((await call('outsider', 'GET', `/boards/${created.id}`)).status).toBe(200);
    expect((await call('member', 'GET', `/boards/${created.id}`)).status).toBe(404);

    // A team of another company does not exist for us.
    const foreignTeam = (await call('otherAdmin', 'POST', '/teams', { name: 'Deles' })).body;
    await writing(0, async () => {
      const res = await call('manager', 'POST', '/boards', {
        name: 'X',
        teamIds: [foreignTeam.id],
      });
      expect(res.status).toBe(404);
    });
  });

  test('a board admin adds members; others get 403 or 404', async () => {
    const created = await newBoard('Com gente');
    const path = `/boards/${created.id}/members`;

    t.clock.advance(1000);
    const added = await writing(1, () => call('manager', 'POST', path, { userId: member.id }));
    expect(added.status).toBe(201);
    expect(added.body).toEqual({ boardId: created.id, userId: member.id, isAdmin: false });
    const event = await lastEventOf(created.id);
    expect(event.type).toBe('board.member_added');
    expect(event.payload).toEqual({ after: { userId: member.id, isAdmin: false } });

    await writing(0, async () => {
      // Already there.
      const again = await call('manager', 'POST', path, { userId: member.id });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('conflict');
      // On the board, but not its admin.
      expect((await call('member', 'POST', path, { userId: outsider.id })).status).toBe(403);
      // Not on the board: it does not exist.
      expect((await call('outsider', 'POST', path, { userId: outsider.id })).status).toBe(404);
      expect((await call('otherAdmin', 'POST', path, { userId: otherAdmin.id })).status).toBe(404);
      // People who do not exist here.
      expect((await call('manager', 'POST', path, { userId: newId() })).status).toBe(404);
      expect((await call('manager', 'POST', path, { userId: otherAdmin.id })).status).toBe(404);
      expect((await call('manager', 'POST', path, {})).status).toBe(400);
    });

    // A company admin administers every board; a member made board admin administers this one.
    t.clock.advance(1000);
    const promoted = await call('admin', 'POST', path, { userId: outsider.id, isAdmin: true });
    expect(promoted.status).toBe(201);
    t.clock.advance(1000);
    expect((await call('outsider', 'POST', path, { userId: guest.id })).status).toBe(201);
    t.clock.reset();

    const read = await call('guest', 'GET', `/boards/${created.id}`);
    expect(read.body.members).toEqual([
      { userId: manager.id, isAdmin: true },
      { userId: member.id, isAdmin: false },
      { userId: outsider.id, isAdmin: true },
      { userId: guest.id, isAdmin: false },
    ]);
    const rows = await db.select().from(boardMembers).where(eq(boardMembers.boardId, created.id));
    expect(rows).toHaveLength(4);
  });
});

describe('stages', () => {
  test('a new stage goes to the end, with its time behaviour', async () => {
    const b = await newBoard('Etapas');
    const created = await writing(1, () =>
      call('manager', 'POST', `/boards/${b.id}/stages`, {
        name: 'Revisão – ação',
        timeBehaviour: 'counting',
      }),
    );
    expect(created.status).toBe(201);
    expect(created.body.id).toMatch(ULID);
    expect(created.body).toMatchObject({
      boardId: b.id,
      name: 'Revisão – ação',
      timeBehaviour: 'counting',
      isFixed: false,
    });
    const event = await lastEventOf(b.id);
    expect(event.type).toBe('board.stage_created');
    expect(event.payload).toEqual({
      stageId: created.body.id,
      after: {
        name: 'Revisão – ação',
        position: created.body.position,
        timeBehaviour: 'counting',
        isAborted: false,
        isFixed: false,
      },
    });

    // Without a time behaviour: not counting.
    const plain = await newStage(b.id, { name: 'Ideias' });
    expect(plain).toMatchObject({ timeBehaviour: 'not_counting', isFixed: false });

    for (const timeBehaviour of ['paused', 'done']) {
      expect(await newStage(b.id, { name: timeBehaviour, timeBehaviour })).toMatchObject({
        timeBehaviour,
      });
    }
    expect((await stagesOf(b.id)).map((stage) => stage.name)).toEqual([
      'Backlog',
      'Revisão – ação',
      'Ideias',
      'paused',
      'done',
    ]);

    await writing(0, async () => {
      const bad = await call('manager', 'POST', `/boards/${b.id}/stages`, {
        name: 'Errada',
        timeBehaviour: 'sometimes',
      });
      expect(bad.status).toBe(400);
    });
  });

  test('a new stage can be put after or before another, never before the Backlog', async () => {
    const b = await newBoard('Ordem');
    const first = b.stages[0];
    const x = await newStage(b.id, { name: 'X' });
    const y = await newStage(b.id, { name: 'Y' });
    await newStage(b.id, { name: 'Logo após o Backlog', after: first.id });
    await newStage(b.id, { name: 'Antes do Y', before: y.id });
    await newStage(b.id, { name: 'Depois do X', after: x.id });
    expect((await stagesOf(b.id)).map((stage) => stage.name)).toEqual([
      'Backlog',
      'Logo após o Backlog',
      'X',
      'Depois do X',
      'Antes do Y',
      'Y',
    ]);

    await writing(0, async () => {
      const res = await call('manager', 'POST', `/boards/${b.id}/stages`, {
        name: 'Na frente',
        before: first.id,
      });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('stage_fixed');

      // A stage of another board is no neighbour.
      const elsewhere = await call('manager', 'POST', `/boards/${b.id}/stages`, {
        name: 'Perdida',
        after: doing.id,
      });
      expect(elsewhere.status).toBe(404);
    });
    expect((await stagesOf(b.id))[0]).toMatchObject({ name: 'Backlog', isFixed: true });
  });

  test('PATCH changes name and time behaviour; the event has only what changed', async () => {
    const b = await newBoard('Mudanças');
    const stage = await newStage(b.id, { name: 'Fazendo', timeBehaviour: 'counting' });
    t.clock.advance(1000);

    const renamed = await writing(1, () =>
      call('manager', 'PATCH', `/stages/${stage.id}`, {
        name: 'Em revisão',
        timeBehaviour: 'counting',
      }),
    );
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({
      id: stage.id,
      name: 'Em revisão',
      timeBehaviour: 'counting',
      isFixed: false,
      position: stage.position,
    });
    expect(renamed.body.updatedAt > stage.updatedAt).toBe(true);
    let event = await lastEventOf(b.id);
    expect(event.type).toBe('board.stage_updated');
    expect(event.payload).toEqual({
      stageId: stage.id,
      before: { name: 'Fazendo' },
      after: { name: 'Em revisão' },
    });

    const paused = await writing(1, () =>
      call('manager', 'PATCH', `/stages/${stage.id}`, { timeBehaviour: 'paused' }),
    );
    expect(paused.body.timeBehaviour).toBe('paused');
    event = await lastEventOf(b.id);
    expect(event.payload).toEqual({
      stageId: stage.id,
      before: { timeBehaviour: 'counting' },
      after: { timeBehaviour: 'paused' },
    });

    // Nothing new: nothing written.
    const same = await writing(0, () =>
      call('manager', 'PATCH', `/stages/${stage.id}`, {
        name: 'Em revisão',
        timeBehaviour: 'paused',
      }),
    );
    expect(same.status).toBe(200);
    expect(same.body).toEqual(paused.body);

    await writing(0, async () => {
      expect((await call('manager', 'PATCH', `/stages/${stage.id}`, {})).status).toBe(400);
      expect(
        (await call('manager', 'PATCH', `/stages/${stage.id}`, { isFixed: true })).status,
      ).toBe(400);
      expect(
        (await call('manager', 'PATCH', `/stages/${stage.id}`, { timeBehaviour: 'x' })).status,
      ).toBe(400);
    });
    t.clock.reset();
  });

  test('PATCH moves a stage after or before another one', async () => {
    const b = await newBoard('Reordenar');
    const a = await newStage(b.id, { name: 'A' });
    const c = await newStage(b.id, { name: 'C' });
    const d = await newStage(b.id, { name: 'D' });
    const names = async () => (await stagesOf(b.id)).map((stage) => stage.name);

    const moved = await writing(1, () =>
      call('manager', 'PATCH', `/stages/${d.id}`, { after: b.stages[0].id }),
    );
    expect(moved.status).toBe(200);
    expect(await names()).toEqual(['Backlog', 'D', 'A', 'C']);
    const event = await lastEventOf(b.id);
    expect(event.type).toBe('board.stage_updated');
    expect(event.payload).toEqual({
      stageId: d.id,
      before: { position: d.position },
      after: { position: moved.body.position },
    });

    await call('manager', 'PATCH', `/stages/${d.id}`, { before: c.id });
    expect(await names()).toEqual(['Backlog', 'A', 'D', 'C']);
    await call('manager', 'PATCH', `/stages/${a.id}`, { after: c.id, name: 'A no fim' });
    expect(await names()).toEqual(['Backlog', 'D', 'C', 'A no fim']);

    // Already there: nothing written.
    await writing(0, async () => {
      expect((await call('manager', 'PATCH', `/stages/${c.id}`, { after: d.id })).status).toBe(200);
      expect((await call('manager', 'PATCH', `/stages/${c.id}`, { before: a.id })).status).toBe(
        200,
      );
      // Next to itself, or next to a stage of another board, means nothing.
      expect((await call('manager', 'PATCH', `/stages/${c.id}`, { after: c.id })).status).toBe(400);
      expect((await call('manager', 'PATCH', `/stages/${c.id}`, { after: doing.id })).status).toBe(
        404,
      );
    });
    expect(await names()).toEqual(['Backlog', 'D', 'C', 'A no fim']);
  });

  test('the Backlog can be renamed; it stays first and keeps its type', async () => {
    // Regression (2026-12-03): the owner asked for the Backlog to be renameable, like any column.
    const b = await newBoard('Fixo');
    const first = b.stages[0];
    const other = await newStage(b.id, { name: 'Outra', timeBehaviour: 'counting' });

    const renamed = await writing(1, () =>
      call('manager', 'PATCH', `/stages/${first.id}`, { name: 'Entrada' }),
    );
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({
      name: 'Entrada',
      isFixed: true,
      timeBehaviour: 'not_counting',
    });
    const event = await lastEventOf(b.id);
    expect(event.type).toBe('board.stage_updated');
    expect(event.payload).toEqual({
      stageId: first.id,
      before: { name: 'Backlog' },
      after: { name: 'Entrada' },
    });

    await writing(0, async () => {
      const attempts: [string, object][] = [
        [first.id, { timeBehaviour: 'counting' }],
        [first.id, { after: other.id }],
        [first.id, { name: 'Outro nome', timeBehaviour: 'paused' }],
        // Nothing goes in front of it either.
        [other.id, { before: first.id }],
      ];
      for (const [stageId, body] of attempts) {
        const res = await call('manager', 'PATCH', `/stages/${stageId}`, body);
        expect([body, res.status, res.body.error.details]).toEqual([
          body,
          422,
          { reason: 'backlog_fixed' },
        ]);
      }
    });

    const after = await stagesOf(b.id);
    expect(after.map((stage) => [stage.name, stage.isFixed])).toEqual([
      ['Entrada', true],
      ['Outra', false],
    ]);
  });

  test('the Backlog is removed like any column: only once it is empty', async () => {
    // Regression (2026-12-03): the owner asked for the Backlog to be deletable, like any column.
    const b = await newBoard('Sem Backlog');
    await call('manager', 'POST', `/boards/${b.id}/members`, { userId: member.id });
    const backlogStage = b.stages[0];
    const working = await newStage(b.id, { name: 'Trabalhando', timeBehaviour: 'counting' });
    await newStage(b.id, { name: 'Entregue', timeBehaviour: 'done' });
    const waiting = await newTask({ boardId: b.id, title: 'Na fila' });
    expect(waiting.stageId).toBe(backlogStage.id);

    const busy = await writing(0, () => call('manager', 'DELETE', `/stages/${backlogStage.id}`));
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('conflict');

    await call('member', 'POST', `/tasks/${waiting.number}/move`, { stageId: working.id });
    const removed = await writing(1, () => call('manager', 'DELETE', `/stages/${backlogStage.id}`));
    expect(removed.status).toBe(204);
    const event = await lastEventOf(b.id);
    expect(event.type).toBe('board.stage_removed');
    expect(event.payload).toMatchObject({
      stageId: backlogStage.id,
      before: { name: 'Backlog', timeBehaviour: 'not_counting', isFixed: true },
    });
    expect((await stagesOf(b.id)).map((stage) => stage.name)).toEqual(['Trabalhando', 'Entregue']);
    // Its task stayed where it was moved.
    expect(await numbersIn(working.id)).toEqual([waiting.number]);

    // Without a Backlog, a task created without a column goes to the board's first one.
    const next = await newTask({ boardId: b.id, title: 'Sem coluna' });
    expect(next.stageId).toBe(working.id);
  });

  test('a board keeps at least one open column', async () => {
    // New tasks without a column land in the first open one, so the board always keeps one.
    const b = await newBoard('Uma aberta');
    const backlogStage = b.stages[0];
    const working = await newStage(b.id, { name: 'Trabalhando', timeBehaviour: 'counting' });
    await newStage(b.id, { name: 'Entregue', timeBehaviour: 'done' });
    expect((await call('manager', 'DELETE', `/stages/${backlogStage.id}`)).status).toBe(204);

    await writing(0, async () => {
      const removed = await call('manager', 'DELETE', `/stages/${working.id}`);
      expect([removed.status, removed.body.error.details]).toEqual([
        422,
        { reason: 'last_open_stage' },
      ]);
      const turnedDone = await call('manager', 'PATCH', `/stages/${working.id}`, {
        timeBehaviour: 'done',
      });
      expect([turnedDone.status, turnedDone.body.error.details]).toEqual([
        422,
        { reason: 'last_open_stage' },
      ]);
    });

    // A Backlog alone on its board is that open column too.
    const lone = await newBoard('Só o Backlog');
    const alone = await call('manager', 'DELETE', `/stages/${lone.stages[0].id}`);
    expect([alone.status, alone.body.error.details]).toEqual([422, { reason: 'last_open_stage' }]);
  });

  test('a stage is removed only when it is empty', async () => {
    const b = await newBoard('Remover');
    await call('manager', 'POST', `/boards/${b.id}/members`, { userId: member.id });
    const stage = await newStage(b.id, { name: 'Temporária', timeBehaviour: 'paused' });
    const task = await newTask({ boardId: b.id, stageId: stage.id, title: 'Ocupa a etapa' });

    const busy = await writing(0, () => call('manager', 'DELETE', `/stages/${stage.id}`));
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('conflict');

    await call('member', 'POST', `/tasks/${task.number}/move`, { stageId: b.stages[0].id });
    const removed = await writing(1, () => call('manager', 'DELETE', `/stages/${stage.id}`));
    expect(removed.status).toBe(204);
    const event = await lastEventOf(b.id);
    expect(event.type).toBe('board.stage_removed');
    expect(event.payload).toEqual({
      stageId: stage.id,
      before: {
        name: 'Temporária',
        position: stage.position,
        timeBehaviour: 'paused',
        isAborted: false,
        isFixed: false,
      },
    });
    expect((await stagesOf(b.id)).map((s) => s.name)).toEqual(['Backlog']);
    expect((await call('manager', 'DELETE', `/stages/${stage.id}`)).status).toBe(404);
    expect((await call('manager', 'PATCH', `/stages/${stage.id}`, { name: 'X' })).status).toBe(404);
  });

  test('delivered tasks still keep a stage from being removed', async () => {
    const b = await newBoard('Remover ocupada');
    await call('manager', 'POST', `/boards/${b.id}/members`, { userId: member.id });
    const delivered = await newStage(b.id, { name: 'Entregue', timeBehaviour: 'done' });
    await newStage(b.id, { name: 'Abortada', timeBehaviour: 'done', isAborted: true });
    const closed = await newTask({ boardId: b.id, stageId: b.stages[0].id, title: 'Feita' });
    await call('member', 'POST', `/tasks/${closed.number}/move`, { stageId: delivered.id });

    const busy = await writing(0, () => call('manager', 'DELETE', `/stages/${delivered.id}`));
    expect(busy.status).toBe(409);
    // The board says so, so the column's menu can tell before anyone tries.
    const hasTasks = (await stagesOf(b.id)).map((stage) => [stage.name, stage.hasTasks]);
    expect(hasTasks).toEqual([
      ['Backlog', false],
      ['Entregue', true],
      ['Abortada', false],
    ]);
  });

  test('only people who may edit the stages are told which ones hold tasks', async () => {
    // `hasTasks` counts tasks the viewer may not see: a member gets no hint of them.
    for (const stage of await stagesOf(board.id, 'member')) {
      expect(stage).not.toHaveProperty('hasTasks');
    }
    for (const stage of await stagesOf(board.id, 'manager')) {
      expect(stage).toHaveProperty('hasTasks');
    }
  });

  test('the board keeps its last done stage', async () => {
    const b = await newBoard('Última entrega');
    const delivered = await newStage(b.id, { name: 'Entregue', timeBehaviour: 'done' });
    const aborted = await newStage(b.id, {
      name: 'Abortada',
      timeBehaviour: 'done',
      isAborted: true,
    });

    expect((await call('manager', 'DELETE', `/stages/${aborted.id}`)).status).toBe(204);
    const last = await writing(0, () => call('manager', 'DELETE', `/stages/${delivered.id}`));
    expect(last.status).toBe(422);
    expect(last.body.error.code).toBe('stage_fixed');
    expect((await stagesOf(b.id)).map((stage) => stage.name)).toEqual(['Backlog', 'Entregue']);
  });

  test('the last done stage cannot stop being done; another done one can', async () => {
    // Regression (2026-11-29): Editar coluna changes a column's time behaviour, and the board
    // keeps a done stage for delivering, as when removing one.
    const b = await newBoard('Última entrega muda');
    const delivered = await newStage(b.id, { name: 'Entregue', timeBehaviour: 'done' });
    const aborted = await newStage(b.id, {
      name: 'Abortada',
      timeBehaviour: 'done',
      isAborted: true,
    });

    const turnedOpen = await call('manager', 'PATCH', `/stages/${aborted.id}`, {
      timeBehaviour: 'paused',
      isAborted: false,
    });
    expect(turnedOpen.status).toBe(200);
    const last = await writing(0, () =>
      call('manager', 'PATCH', `/stages/${delivered.id}`, { timeBehaviour: 'counting' }),
    );
    expect(last.status).toBe(422);
    expect(last.body.error.code).toBe('stage_fixed');
    expect(last.body.error.details).toEqual({ reason: 'last_done_stage' });
    // Renaming it is still fine.
    const renamed = await call('manager', 'PATCH', `/stages/${delivered.id}`, { name: 'Feita' });
    expect(renamed.body).toMatchObject({ name: 'Feita', timeBehaviour: 'done' });
  });

  test('each stage_fixed refusal says its reason in details', async () => {
    const b = await newBoard('Motivos');
    const open = await newStage(b.id, { name: 'Aberta', timeBehaviour: 'counting' });
    const delivered = await newStage(b.id, { name: 'Entregue', timeBehaviour: 'done' });

    await writing(0, async () => {
      const attempts: [string, object, string][] = [
        [b.stages[0].id, { timeBehaviour: 'counting' }, 'backlog_fixed'],
        [open.id, { before: b.stages[0].id }, 'backlog_fixed'],
        [open.id, { after: delivered.id }, 'done_stages_last'],
      ];
      for (const [stageId, body, reason] of attempts) {
        const res = await call('manager', 'PATCH', `/stages/${stageId}`, body);
        expect([body, res.status, res.body.error.details]).toEqual([body, 422, { reason }]);
      }
    });
  });

  test('a new open stage goes before the done stages, and one turned done joins them', async () => {
    const b = await newBoard('Grupos');
    const a = await newStage(b.id, { name: 'A' });
    const delivered = await newStage(b.id, { name: 'Entregue', timeBehaviour: 'done' });
    const names = async () => (await stagesOf(b.id)).map((stage) => stage.name);

    // No place given: an open stage ends the open ones, a done stage ends the board.
    const c = await newStage(b.id, { name: 'C' });
    await newStage(b.id, { name: 'Abortada', timeBehaviour: 'done', isAborted: true });
    expect(await names()).toEqual(['Backlog', 'A', 'C', 'Entregue', 'Abortada']);

    // A place across the done stages is refused, as for a move.
    const across = await call('manager', 'POST', `/boards/${b.id}/stages`, {
      name: 'Fora',
      after: delivered.id,
    });
    expect(across.status).toBe(422);
    expect(across.body.error.code).toBe('stage_fixed');

    // Turned done, a middle stage moves to the start of the done stages; turned open again, to
    // the end of the open ones.
    expect(
      (await call('manager', 'PATCH', `/stages/${a.id}`, { timeBehaviour: 'done' })).status,
    ).toBe(200);
    expect(await names()).toEqual(['Backlog', 'C', 'A', 'Entregue', 'Abortada']);
    expect(
      (await call('manager', 'PATCH', `/stages/${delivered.id}`, { timeBehaviour: 'paused' }))
        .status,
    ).toBe(200);
    expect(await names()).toEqual(['Backlog', 'C', 'Entregue', 'A', 'Abortada']);
    // So the open stages can still move among themselves.
    expect(
      (await call('manager', 'PATCH', `/stages/${c.id}`, { after: delivered.id })).status,
    ).toBe(200);
    expect(await names()).toEqual(['Backlog', 'Entregue', 'C', 'A', 'Abortada']);
  });

  test('done stages stay at the end: a move past them is refused', async () => {
    const b = await newBoard('Ordem');
    const a = await newStage(b.id, { name: 'A' });
    const c = await newStage(b.id, { name: 'C' });
    const delivered = await newStage(b.id, { name: 'Entregue', timeBehaviour: 'done' });
    const aborted = await newStage(b.id, {
      name: 'Abortada',
      timeBehaviour: 'done',
      isAborted: true,
    });
    const names = async () => (await stagesOf(b.id)).map((stage) => stage.name);

    await writing(0, async () => {
      const attempts: [string, object][] = [
        [a.id, { after: delivered.id }],
        [a.id, { after: aborted.id }],
        [c.id, { before: aborted.id }],
        [delivered.id, { before: c.id }],
        [aborted.id, { after: b.stages[0].id }],
      ];
      for (const [stageId, body] of attempts) {
        const res = await call('manager', 'PATCH', `/stages/${stageId}`, body);
        expect([body, res.status]).toEqual([body, 422]);
        expect(res.body.error.code).toBe('stage_fixed');
        expect(res.body.error.message).toMatch(/done stages/i);
      }
    });
    expect(await names()).toEqual(['Backlog', 'A', 'C', 'Entregue', 'Abortada']);

    // Moves inside each group are fine.
    expect((await call('manager', 'PATCH', `/stages/${a.id}`, { after: c.id })).status).toBe(200);
    expect(
      (await call('manager', 'PATCH', `/stages/${a.id}`, { before: delivered.id })).status,
    ).toBe(200);
    expect(
      (await call('manager', 'PATCH', `/stages/${aborted.id}`, { before: delivered.id })).status,
    ).toBe(200);
    expect(await names()).toEqual(['Backlog', 'C', 'A', 'Abortada', 'Entregue']);
  });

  test('only board admins change stages: 403 on the board, 404 off it', async () => {
    const readOnly = await serviceToken(['read:all']);
    await writing(0, async () => {
      const attempts: ['POST' | 'PATCH' | 'DELETE', string, object?][] = [
        ['POST', `/boards/${board.id}/stages`, { name: 'Nova' }],
        ['PATCH', `/stages/${doing.id}`, { name: 'Nova' }],
        ['DELETE', `/stages/${doing.id}`],
      ];
      for (const [method, path, body] of attempts) {
        for (const who of ['member', 'guest'] as const) {
          const res = await call(who, method, path, body);
          expect([who, method, res.status]).toEqual([who, method, 403]);
        }
        for (const who of ['outsider', 'otherAdmin'] as const) {
          const res = await call(who, method, path, body);
          expect([who, method, res.status]).toEqual([who, method, 404]);
          expect(res.body.error.code).toBe('not_found');
        }
      }
      // A read-only service token sees the board but may not change it.
      const res = await call({ bearer: readOnly }, 'PATCH', `/stages/${doing.id}`, { name: 'N' });
      expect(res.status).toBe(403);
    });
  });
});

describe('tasks', () => {
  test('create assigns sequential numbers; explicit number allowed for admin only', async () => {
    const first = await writing(1, () => newTask({ boardId: board.id, title: 'Primeira' }));
    const second = await newTask({ boardId: board.id, title: 'Segunda' });
    expect(first.id).toMatch(ULID);
    expect(second.number).toBe(first.number + 1);
    expect(first).toMatchObject({
      title: 'Primeira',
      boardId: board.id,
      stageId: backlog.id,
      projectId,
      typeId: null,
      desiredStartAt: null,
      desiredDueAt: null,
      isUrgent: false,
      isClosed: false,
      createdBy: member.id,
      flags: [],
    });

    const explicit = second.number + 100;
    await writing(0, async () => {
      for (const who of ['manager', 'member'] as const) {
        const res = await call(who, 'POST', '/tasks', {
          boardId: board.id,
          projectId,
          title: 'Com número',
          number: explicit,
        });
        expect([who, res.status]).toEqual([who, 403]);
      }
    });
    const imported = await newTask(
      { boardId: board.id, title: 'Importada', number: explicit },
      'admin',
    );
    expect(imported.number).toBe(explicit);

    // A number that is taken is a conflict; the next free one comes after the highest.
    const taken = await writing(0, () =>
      call('admin', 'POST', '/tasks', {
        boardId: board.id,
        projectId,
        title: 'Repetida',
        number: explicit,
      }),
    );
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('conflict');
    expect((await newTask({ boardId: board.id, title: 'Depois' })).number).toBe(explicit + 1);

    // A lower free number can still be given by hand, and does not move the counter back.
    const gap = await newTask(
      { boardId: board.id, title: 'No buraco', number: explicit - 1 },
      'admin',
    );
    expect(gap.number).toBe(explicit - 1);
    expect((await newTask({ boardId: board.id, title: 'Segue' })).number).toBe(explicit + 2);

    const history = await eventsOf(first.id);
    expect(history).toHaveLength(1);
    expect(history[0]!.type).toBe('task.created');
    expect(history[0]!.payload).toEqual({
      // No chain asked for: rules are opt-in (spec §22, 2026-11-29).
      appliedChainRule: false,
      after: {
        number: first.number,
        boardId: board.id,
        stageId: backlog.id,
        position: first.position,
        isClosed: false,
        createdBy: member.id,
        title: 'Primeira',
        projectId,
        typeId: null,
        desiredStartAt: null,
        desiredDueAt: null,
        isUrgent: false,
        description: null,
        createdFromTaskId: null,
        estimateMinutes: null,
        isOngoing: false,
      },
    });
  });

  test('numbers are per company', async () => {
    const theirs = (await call('otherAdmin', 'POST', '/boards', { name: 'Quadro deles' })).body;
    const one = await newTask({ boardId: theirs.id, title: 'Deles' }, 'otherAdmin');
    const two = await newTask({ boardId: theirs.id, title: 'Deles também' }, 'otherAdmin');
    expect([one.number, two.number]).toEqual([1, 2]);
    const [counter] = await db
      .select()
      .from(taskCounters)
      .where(eq(taskCounters.companyId, otherAdmin.companyId));
    expect(counter?.lastNumber).toBe(2);
  });

  test('ten tasks created at once get ten different numbers and places', async () => {
    const b = await newBoard('Simultâneas');
    const replies = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        call('manager', 'POST', '/tasks', {
          boardId: b.id,
          projectId,
          title: `Ao mesmo tempo ${i}`,
        }),
      ),
    );
    expect(replies.map((r) => r.status)).toEqual(Array(10).fill(201));
    const numbers = replies.map((r) => r.body.number).sort((x, y) => x - y);
    expect(new Set(numbers).size).toBe(10);
    expect(numbers.at(-1)! - numbers[0]!).toBe(9);
    expect(new Set(replies.map((r) => r.body.position)).size).toBe(10);
    expect((await numbersIn(b.stages[0].id)).sort((x, y) => x - y)).toEqual(numbers);
  });

  test('title with accents/emoji round-trips via API', async () => {
    const title = 'Revisão – ação 🚀 çãõ “aspas” 日本';
    const created = await newTask({ boardId: board.id, title: `  ${title}  ` });
    expect(created.title).toBe(title);

    const read = await call('member', 'GET', `/tasks/${created.number}`);
    expect(read.status).toBe(200);
    expect(read.body.title).toBe(title);
    const { flags: _flags, ...asRead } = created;
    expect(read.body).toEqual(asRead);

    const listed = await listAll('member', `/tasks?boardId=${board.id}`);
    expect(listed.find((task) => task.number === created.number).title).toBe(title);

    const [row] = await db.select().from(tasks).where(eq(tasks.id, created.id));
    expect(row?.title).toBe(title);
    expect(((await lastEventOf(created.id)).payload as any).after.title).toBe(title);

    const renamed = await call('member', 'PATCH', `/tasks/${created.number}`, {
      title: 'Ação 👍 – concluída',
    });
    expect(renamed.body.title).toBe('Ação 👍 – concluída');
    expect((await call('member', 'GET', `/tasks/${created.number}`)).body.title).toBe(
      'Ação 👍 – concluída',
    );
  });

  test('a task goes to the Backlog, or to the stage asked for, at the end', async () => {
    const b = await newBoard('Lugares', 'admin');
    const stage = await newStage(b.id, { name: 'Fazendo', timeBehaviour: 'counting' }, 'admin');
    const one = await newTask({ boardId: b.id, title: 'Um' }, 'admin');
    const two = await newTask({ boardId: b.id, title: 'Dois' }, 'admin');
    const three = await newTask({ boardId: b.id, stageId: stage.id, title: 'Três' }, 'admin');
    expect([one.stageId, two.stageId, three.stageId]).toEqual([
      b.stages[0].id,
      b.stages[0].id,
      stage.id,
    ]);
    expect(one.position < two.position).toBe(true);
    expect(await numbersIn(b.stages[0].id)).toEqual([one.number, two.number]);
    expect(await numbersIn(stage.id)).toEqual([three.number]);

    await writing(0, async () => {
      // A stage of another board.
      const wrong = await call('admin', 'POST', '/tasks', {
        boardId: b.id,
        projectId,
        stageId: doing.id,
        title: 'Errada',
      });
      expect(wrong.status).toBe(400);
      expect(wrong.body.error.code).toBe('validation');
      const bodies = [
        { boardId: b.id },
        { boardId: b.id, title: '   ' },
        { boardId: b.id, title: 'x'.repeat(501) },
        { boardId: b.id, title: 'X', desiredDueAt: '01/12/2026' },
        { boardId: b.id, title: 'X', number: 0 },
        { boardId: b.id, title: 'X', isClosed: true },
        { title: 'Sem quadro' },
      ];
      for (const body of bodies) {
        expect((await call('admin', 'POST', '/tasks', { projectId, ...body })).status).toBe(400);
      }
      for (const body of [
        { boardId: newId(), title: 'X' },
        { boardId: b.id, stageId: newId(), title: 'X' },
        { boardId: b.id, title: 'X', projectId: newId() },
        { boardId: b.id, title: 'X', typeId: newId() },
      ]) {
        expect((await call('admin', 'POST', '/tasks', { projectId, ...body })).status).toBe(404);
      }
    });
  });

  test('a task carries project, dates and urgency; PATCH changes only what is sent', async () => {
    const client = (await call('manager', 'POST', '/clients', { name: 'Clínica São João' })).body;
    const project = (
      await call('manager', 'POST', '/projects', { clientId: client.id, name: 'Site' })
    ).body;
    const foreignClient = (await call('otherAdmin', 'POST', '/clients', { name: 'Deles' })).body;
    const foreignProject = (
      await call('otherAdmin', 'POST', '/projects', { clientId: foreignClient.id, name: 'Deles' })
    ).body;

    const created = await newTask({
      boardId: board.id,
      title: 'Com tudo',
      projectId: project.id,
      desiredStartAt: '2026-12-01T12:00:00Z',
      desiredDueAt: '2026-12-05T21:30:00.123Z',
      isUrgent: true,
    });
    expect(created).toMatchObject({
      projectId: project.id,
      desiredStartAt: '2026-12-01T12:00:00.000Z',
      desiredDueAt: '2026-12-05T21:30:00.123Z',
      isUrgent: true,
    });
    expect(((await lastEventOf(created.id)).payload as any).after).toMatchObject({
      projectId: project.id,
      desiredStartAt: '2026-12-01T12:00:00.000Z',
      desiredDueAt: '2026-12-05T21:30:00.123Z',
      isUrgent: true,
    });

    t.clock.advance(1000);
    const path = `/tasks/${created.number}`;
    const patched = await writing(1, () =>
      call('member', 'PATCH', path, {
        title: 'Com tudo', // unchanged
        desiredStartAt: '2026-12-01T12:00:00.000Z', // unchanged
        desiredDueAt: null,
        isUrgent: false,
      }),
    );
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({
      title: 'Com tudo',
      projectId: project.id,
      desiredStartAt: '2026-12-01T12:00:00.000Z',
      desiredDueAt: null,
      isUrgent: false,
      position: created.position,
      flags: [],
    });
    expect(patched.body.updatedAt > created.updatedAt).toBe(true);
    let event = await lastEventOf(created.id);
    expect(event.type).toBe('task.updated');
    expect(event.payload).toEqual({
      before: { desiredDueAt: '2026-12-05T21:30:00.123Z', isUrgent: true },
      after: { desiredDueAt: null, isUrgent: false },
    });
    expect(event.actorId).toBe(member.id);

    // Every task belongs to a project, so the project cannot be taken away.
    const cleared = await writing(0, () =>
      call('member', 'PATCH', path, { projectId: null, title: 'Sem projeto' }),
    );
    expect(cleared.status).toBe(400);

    // Nothing new: nothing written.
    const same = await writing(0, () =>
      call('member', 'PATCH', path, { title: 'Com tudo', projectId: project.id, isUrgent: false }),
    );
    expect(same.status).toBe(200);
    expect(same.body.updatedAt).toBe((await call('member', 'GET', path)).body.updatedAt);

    await writing(0, async () => {
      expect((await call('member', 'PATCH', path, {})).status).toBe(400);
      expect((await call('member', 'PATCH', path, { number: 9 })).status).toBe(400);
      expect((await call('member', 'PATCH', path, { stageId: doing.id })).status).toBe(400);
      expect((await call('member', 'PATCH', path, { title: '' })).status).toBe(400);
      expect((await call('member', 'PATCH', path, { projectId: foreignProject.id })).status).toBe(
        404,
      );
      expect((await call('member', 'PATCH', path, { typeId: newId() })).status).toBe(404);
      expect((await call('member', 'PATCH', '/tasks/abc', { title: 'X' })).status).toBe(400);
    });
    t.clock.reset();
  });

  test('the list is ordered by position, filtered by board or stage, and paged', async () => {
    const b = await newBoard('Listagem', 'admin');
    const stage = await newStage(b.id, { name: 'Fazendo' }, 'admin');
    const inBacklog: any[] = [];
    for (const title of ['a', 'b', 'c', 'd', 'e']) {
      inBacklog.push(await newTask({ boardId: b.id, title }, 'admin'));
    }
    const inStage = await newTask({ boardId: b.id, stageId: stage.id, title: 'f' }, 'admin');
    // Put the last one first, so the order is not the order of creation.
    await call('admin', 'POST', `/tasks/${inBacklog[4]!.number}/move`, {
      stageId: b.stages[0].id,
      before: inBacklog[0]!.number,
    });
    const expected = [4, 0, 1, 2, 3].map((i) => inBacklog[i]!.number);

    const paged = await listAll('admin', `/tasks?stageId=${b.stages[0].id}`, 2);
    expect(paged.map((task) => task.number)).toEqual(expected);
    expect(paged.map((task) => task.position)).toEqual(
      [...paged.map((task) => task.position)].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)),
    );
    expect(paged[0]).not.toHaveProperty('flags');

    const ofBoard = await listAll('admin', `/tasks?boardId=${b.id}`, 4);
    expect(ofBoard.map((task) => task.number).sort()).toEqual([...expected, inStage.number].sort());
    // Within each stage the order holds.
    expect(
      ofBoard.filter((task) => task.stageId === b.stages[0].id).map((task) => task.number),
    ).toEqual(expected);
    expect(await listAll('admin', `/tasks?boardId=${b.id}&stageId=${stage.id}`)).toHaveLength(1);
    // A stage that is not of that board: nothing.
    expect(await listAll('admin', `/tasks?boardId=${b.id}&stageId=${doing.id}`)).toEqual([]);

    // Without a filter: every task the caller can see, and no other (deleted ones are gone).
    const all = await listAll('admin', '/tasks');
    const rows = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.companyId, admin.companyId));
    expect(all.map((task) => task.id).sort()).toEqual(rows.map((row) => row.id).sort());
    const forMember = await listAll('member', '/tasks');
    expect(forMember.length).toBeGreaterThan(0);
    expect(forMember.every((task) => task.boardId !== b.id)).toBe(true);
    expect(await listAll('outsider', '/tasks')).toEqual([]);

    // A board or stage the caller cannot see is a 404, not an empty list.
    for (const who of ['member', 'outsider', 'otherAdmin'] as const) {
      expect((await call(who, 'GET', `/tasks?boardId=${b.id}`)).status).toBe(404);
      expect((await call(who, 'GET', `/tasks?stageId=${stage.id}`)).status).toBe(404);
    }
    expect((await call('admin', 'GET', '/tasks?limit=0')).status).toBe(400);
    expect((await call('admin', 'GET', '/tasks?cursor=nope')).status).toBe(400);
  });

  test('move places the task between neighbours and emits task.moved {fromStageId,toStageId}', async () => {
    const b = await newBoard('Mover', 'admin');
    const first = b.stages[0];
    const working = await newStage(
      b.id,
      { name: 'Trabalhando', timeBehaviour: 'counting' },
      'admin',
    );
    const finished = await newStage(b.id, { name: 'Feito', timeBehaviour: 'done' }, 'admin');
    const make = (title: string, stageId?: string) =>
      newTask({ boardId: b.id, title, ...(stageId ? { stageId } : {}) }, 'admin');
    const a = await make('A', working.id);
    const c = await make('C', working.id);
    const x = await make('X');
    t.clock.advance(1000);

    // Forward, between two tasks.
    const moved = await writing(1, () =>
      call('admin', 'POST', `/tasks/${x.number}/move`, { stageId: working.id, after: a.number }),
    );
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ number: x.number, stageId: working.id, flags: [] });
    expect(a.position < moved.body.position && moved.body.position < c.position).toBe(true);
    expect(moved.body.updatedAt > x.updatedAt).toBe(true);
    expect(await numbersIn(working.id)).toEqual([a.number, x.number, c.number]);
    expect(await numbersIn(first.id)).toEqual([]);
    let event = await lastEventOf(x.id);
    expect(event.type).toBe('task.moved');
    expect(event.payload).toEqual({
      fromStageId: first.id,
      toStageId: working.id,
      fromPosition: x.position,
      toPosition: moved.body.position,
    });
    expect(event.entityType).toBe('task');

    // Within the stage: to the front, with `before`.
    const front = await writing(1, () =>
      call('admin', 'POST', `/tasks/${x.number}/move`, { stageId: working.id, before: a.number }),
    );
    expect(await numbersIn(working.id)).toEqual([x.number, a.number, c.number]);
    event = await lastEventOf(x.id);
    expect(event.payload).toEqual({
      fromStageId: working.id,
      toStageId: working.id,
      fromPosition: moved.body.position,
      toPosition: front.body.position,
    });

    // To the end of the same stage (no neighbour given), then with both neighbours.
    await call('admin', 'POST', `/tasks/${x.number}/move`, { stageId: working.id });
    expect(await numbersIn(working.id)).toEqual([a.number, c.number, x.number]);
    await call('admin', 'POST', `/tasks/${x.number}/move`, {
      stageId: working.id,
      after: a.number,
      before: c.number,
    });
    expect(await numbersIn(working.id)).toEqual([a.number, x.number, c.number]);

    // Forward to a done stage, and all the way back to the Backlog: any stage, either direction.
    const toDone = await call('admin', 'POST', `/tasks/${x.number}/move`, { stageId: finished.id });
    expect(toDone.body.stageId).toBe(finished.id);
    // Out of the done stage is a reopening: the move, then its `task.reopened`.
    const back = await writing(2, () =>
      call('admin', 'POST', `/tasks/${x.number}/move`, { stageId: first.id }),
    );
    expect(back.status).toBe(200);
    expect(back.body.stageId).toBe(first.id);
    const [moveBack, reopened] = (await eventsOf(x.id)).slice(-2);
    expect(moveBack!.payload).toMatchObject({ fromStageId: finished.id, toStageId: first.id });
    expect(reopened!.type).toBe('task.reopened');
    const skipping = await call('admin', 'POST', `/tasks/${a.number}/move`, {
      stageId: first.id,
      before: x.number,
    });
    expect(skipping.status).toBe(200);
    expect(await numbersIn(first.id)).toEqual([a.number, x.number]);
    expect(await numbersIn(working.id)).toEqual([c.number]);

    // Already there: nothing written.
    await writing(0, async () => {
      for (const body of [
        { stageId: first.id, after: a.number },
        { stageId: first.id },
        { stageId: first.id, after: a.number, before: undefined },
      ]) {
        const same = await call('admin', 'POST', `/tasks/${x.number}/move`, body);
        expect(same.status).toBe(200);
        expect(same.body.position).toBe(back.body.position);
      }
      const sameFirst = await call('admin', 'POST', `/tasks/${a.number}/move`, {
        stageId: first.id,
        before: x.number,
      });
      expect(sameFirst.body.position).toBe(skipping.body.position);
    });

    await writing(0, async () => {
      const path = `/tasks/${x.number}/move`;
      // A neighbour that is in another stage, or the neighbours the wrong way round.
      const elsewhere = await call('admin', 'POST', path, { stageId: first.id, after: c.number });
      expect(elsewhere.status).toBe(409);
      expect(elsewhere.body.error.code).toBe('conflict');
    });
    await call('admin', 'POST', `/tasks/${c.number}/move`, { stageId: first.id });
    await writing(0, async () => {
      const path = `/tasks/${x.number}/move`;
      const reversed = await call('admin', 'POST', path, {
        stageId: first.id,
        after: c.number,
        before: a.number,
      });
      expect(reversed.status).toBe(409);
    });
    await writing(0, async () => {
      const path = `/tasks/${x.number}/move`;
      // Next to itself; a stage of another board; things that do not exist.
      expect(
        (await call('admin', 'POST', path, { stageId: first.id, after: x.number })).status,
      ).toBe(400);
      expect((await call('admin', 'POST', path, { stageId: doing.id })).status).toBe(400);
      expect((await call('admin', 'POST', path, {})).status).toBe(400);
      expect((await call('admin', 'POST', path, { stageId: newId() })).status).toBe(404);
      expect(
        (await call('admin', 'POST', path, { stageId: first.id, after: 999_999_999 })).status,
      ).toBe(404);
    });
    t.clock.reset();
  });

  test('concurrent moves keep unique positions', async () => {
    const b = await newBoard('Concorrência', 'admin');
    const target = await newStage(b.id, { name: 'Fazendo', timeBehaviour: 'counting' }, 'admin');
    const lower = await newTask({ boardId: b.id, stageId: target.id, title: 'Antes' }, 'admin');
    const upper = await newTask({ boardId: b.id, stageId: target.id, title: 'Depois' }, 'admin');
    const moving = [];
    for (let i = 0; i < 10; i++) {
      moving.push(await newTask({ boardId: b.id, title: `Cartão ${i}` }, 'admin'));
    }

    // Ten people drop ten cards into the same gap at the same moment.
    const before = await eventCount();
    const replies = await Promise.all(
      moving.map((task) =>
        call('admin', 'POST', `/tasks/${task.number}/move`, {
          stageId: target.id,
          after: lower.number,
        }),
      ),
    );
    expect(replies.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect((await eventCount()) - before).toBe(10);

    const positions = replies.map((r) => r.body.position);
    expect(new Set(positions).size).toBe(10);
    for (const position of positions) {
      expect(lower.position < position && position < upper.position).toBe(true);
    }

    const read = await listAll('admin', `/tasks?stageId=${target.id}`, 5);
    expect(read).toHaveLength(12);
    expect(read[0].number).toBe(lower.number);
    expect(read.at(-1).number).toBe(upper.number);
    expect(new Set(read.map((task) => task.position)).size).toBe(12);
    // What each mover was told is what the stage holds, and reading again gives the same order.
    for (const reply of replies) {
      expect(read.find((task) => task.number === reply.body.number).position).toBe(
        reply.body.position,
      );
    }
    const again = await listAll('admin', `/tasks?stageId=${target.id}`);
    expect(again.map((task) => task.number)).toEqual(read.map((task) => task.number));
    expect(await numbersIn(b.stages[0].id)).toEqual([]);

    // And the other way at once: half to the front of the Backlog, half reordered in place.
    const mixed = await Promise.all(
      moving.map((task, i) =>
        call('admin', 'POST', `/tasks/${task.number}/move`, {
          stageId: i % 2 === 0 ? b.stages[0].id : target.id,
          ...(i % 2 === 0 ? {} : { before: upper.number }),
        }),
      ),
    );
    expect(mixed.map((r) => r.status)).toEqual(Array(10).fill(200));
    const everything = await listAll('admin', `/tasks?boardId=${b.id}`);
    expect(everything).toHaveLength(12);
    expect(new Set(everything.map((task) => `${task.stageId} ${task.position}`)).size).toBe(12);
    expect(await numbersIn(b.stages[0].id)).toHaveLength(5);
  });

  test('user who cannot see the board gets 404 for GET/PATCH/move of its tasks by number', async () => {
    const task = await newTask({ boardId: board.id, title: 'Segredo' });
    const unused = 987_654_321;
    const requests: ['GET' | 'PATCH' | 'POST', string, object?][] = [
      ['GET', '', undefined],
      ['PATCH', '', { title: 'Achei' }],
      ['POST', '/move', { stageId: doing.id }],
      ['POST', '/move', { stageId: backlog.id }],
    ];

    await writing(0, async () => {
      for (const [method, suffix, body] of requests) {
        const missing = await call('outsider', method, `/tasks/${unused}${suffix}`, body);
        expect(missing.status).toBe(404);
        for (const who of ['outsider', 'otherAdmin'] as const) {
          const hidden = await call(who, method, `/tasks/${task.number}${suffix}`, body);
          expect([who, method, hidden.status]).toEqual([who, method, 404]);
          // Exactly what a number nobody has answers.
          expect(hidden.body).toEqual(missing.body);
        }
      }
      // Nor can it be used as a neighbour, or its board as a place to create.
      expect(
        (
          await call('outsider', 'POST', '/tasks', {
            boardId: board.id,
            projectId,
            title: 'Entrei',
          })
        ).status,
      ).toBe(404);
    });

    const [row] = await db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(row).toMatchObject({ title: 'Segredo', stageId: backlog.id });
    // The same number in another company is another task.
    const theirBoard = (await call('otherAdmin', 'POST', '/boards', { name: 'Outro' })).body;
    const theirs = await newTask(
      { boardId: theirBoard.id, title: 'Mesmo número', number: task.number },
      'otherAdmin',
    );
    expect((await call('otherAdmin', 'GET', `/tasks/${task.number}`)).body.id).toBe(theirs.id);
    expect((await call('member', 'GET', `/tasks/${task.number}`)).body.id).toBe(task.id);
  });

  test('a guest on the board reads its tasks but changes nothing', async () => {
    const task = await newTask({ boardId: board.id, title: 'Para ver' });
    expect((await call('guest', 'GET', `/tasks/${task.number}`)).status).toBe(200);
    expect((await listAll('guest', `/tasks?boardId=${board.id}`)).length).toBeGreaterThan(0);
    await writing(0, async () => {
      const attempts: ['POST' | 'PATCH', string, object][] = [
        ['POST', '/tasks', { boardId: board.id, projectId, title: 'Do convidado' }],
        ['PATCH', `/tasks/${task.number}`, { title: 'Mudei' }],
        ['POST', `/tasks/${task.number}/move`, { stageId: doing.id }],
      ];
      for (const [method, path, body] of attempts) {
        const res = await call('guest', method, path, body);
        expect([method, path, res.status]).toEqual([method, path, 403]);
        expect(res.body.error.code).toBe('forbidden');
      }
    });
  });

  test('service tokens: read:all reads, write:all is needed to change', async () => {
    const readOnly = { bearer: await serviceToken(['read:all']) };
    const readWrite = { bearer: await serviceToken(['read:all', 'write:all']) };
    const writeOnly = { bearer: await serviceToken(['write:all']) };
    const task = await newTask({ boardId: board.id, title: 'Da API' }, readWrite);
    expect(task.createdBy).toBeNull();
    expect((await lastEventOf(task.id)).actorType).toBe('service');

    expect((await call(readOnly, 'GET', `/tasks/${task.number}`)).status).toBe(200);
    await writing(0, async () => {
      expect(
        (await call(readOnly, 'POST', '/tasks', { boardId: board.id, projectId, title: 'Não' }))
          .status,
      ).toBe(403);
      expect(
        (await call(readOnly, 'PATCH', `/tasks/${task.number}`, { title: 'Não' })).status,
      ).toBe(403);
      expect(
        (await call(readOnly, 'POST', `/tasks/${task.number}/move`, { stageId: doing.id })).status,
      ).toBe(403);
      // Without read:all the token may not read, and to its writes nothing exists.
      expect((await call(writeOnly, 'GET', `/tasks/${task.number}`)).status).toBe(403);
      expect(
        (await call(writeOnly, 'POST', '/tasks', { boardId: board.id, projectId, title: 'Não' }))
          .status,
      ).toBe(404);
      // Choosing the number is for admins and the importer.
      expect(
        (
          await call(readWrite, 'POST', '/tasks', {
            boardId: board.id,
            projectId,
            title: 'N',
            number: 77_777,
          })
        ).status,
      ).toBe(403);
    });
    const moved = await call(readWrite, 'POST', `/tasks/${task.number}/move`, {
      stageId: doing.id,
    });
    expect(moved.status).toBe(200);
    expect(
      (await call(readWrite, 'PATCH', `/tasks/${task.number}`, { isUrgent: true })).status,
    ).toBe(200);
  });
});

describe('board rules (guards)', () => {
  test('a registered block guard on task.create returns 422 with the rule message and creates nothing', async () => {
    const [{ n: tasksBefore } = { n: 0 }] = await db.select({ n: count() }).from(tasks);
    const [counterBefore] = await db
      .select()
      .from(taskCounters)
      .where(eq(taskCounters.companyId, admin.companyId));

    const res = await writing(0, () =>
      call('member', 'POST', '/tasks', {
        boardId: board.id,
        projectId,
        title: 'Entrega [bloquear]',
      }),
    );
    expect(res.status).toBe(422);
    expect(res.body.error).toEqual({
      code: 'blocked',
      message: 'Falta o changelog 📝',
      details: { ruleId: 'regra-changelog', message: 'Falta o changelog 📝' },
    });

    const [{ n: tasksAfter } = { n: 0 }] = await db.select({ n: count() }).from(tasks);
    expect(tasksAfter).toBe(tasksBefore);
    // Not even the number was used up.
    const [counterAfter] = await db
      .select()
      .from(taskCounters)
      .where(eq(taskCounters.companyId, admin.companyId));
    expect(counterAfter?.lastNumber).toBe(counterBefore?.lastNumber);
    const next = await newTask({ boardId: board.id, title: 'Entrega com changelog' });
    expect(next.number).toBe(counterBefore!.lastNumber + 1);
  });

  test('a guard on task.move can flag the move or block it', async () => {
    const flagged = await newTask({ boardId: board.id, title: 'Sem estimativa [avisar]' });
    const moved = await writing(1, () =>
      call('member', 'POST', `/tasks/${flagged.number}/move`, { stageId: doing.id }),
    );
    expect(moved.status).toBe(200);
    expect(moved.body.stageId).toBe(doing.id);
    expect(moved.body.flags).toEqual([{ ruleId: 'regra-aviso', message: 'Falta estimativa' }]);

    const locked = await newTask({ boardId: board.id, title: 'Travada [não mover]' });
    const refused = await writing(0, () =>
      call('member', 'POST', `/tasks/${locked.number}/move`, { stageId: done.id }),
    );
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({
      code: 'blocked',
      message: 'Esta tarefa não pode mudar de etapa',
    });
    const [row] = await db.select().from(tasks).where(eq(tasks.id, locked.id));
    expect(row).toMatchObject({ stageId: backlog.id, position: locked.position });
  });
});

describe('the API document', () => {
  test('lists the board, stage and task routes, and nothing under /api/v1.0', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    const expected: Record<string, string[]> = {
      '/api/v1/boards': ['get', 'post'],
      '/api/v1/boards/{id}': ['get', 'patch', 'delete'],
      '/api/v1/boards/{id}/members': ['post'],
      '/api/v1/boards/{id}/members/{userId}': ['delete'],
      '/api/v1/boards/{id}/stages': ['post'],
      '/api/v1/stages/{id}': ['patch', 'delete'],
      '/api/v1/tasks': ['get', 'post'],
      '/api/v1/tasks/{number}': ['get', 'patch', 'delete'],
      '/api/v1/task-types': ['get', 'post'],
      '/api/v1/tasks/{number}/move': ['post'],
      '/api/v1/tasks/{number}/clone': ['post'],
      '/api/v1/tasks/{number}/comments': ['get', 'post'],
      '/api/v1/comments/{id}': ['patch', 'delete'],
      '/api/v1/me/preferences': ['patch'],
    };
    for (const [path, methods] of Object.entries(expected)) {
      expect(Object.keys(doc.paths[path] ?? {}).sort()).toEqual([...methods].sort());
    }
    const stage = JSON.stringify(doc.paths['/api/v1/boards/{id}/stages'].post.responses['201']);
    expect(stage).toContain('timeBehaviour');
    expect(stage).toContain('isFixed');
    expect(app.routeTable.some((route) => route.url.startsWith('/api/v1.0'))).toBe(false);
  });

  test('stages always come back with timeBehaviour and isFixed', async () => {
    const stages = await stagesOf(board.id);
    expect(stages.map((stage) => [stage.name, stage.timeBehaviour, stage.isFixed])).toEqual([
      ['Backlog', 'not_counting', true],
      ['Trabalhando', 'counting', false],
      ['Concluído', 'done', false],
    ]);
    const rows = await db.select().from(boardStages).where(eq(boardStages.boardId, board.id));
    expect(rows.filter((row) => row.isFixed)).toHaveLength(1);
  });
});
