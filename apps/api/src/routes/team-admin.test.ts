// Configurações › Equipes: locking a team (its boards take nothing new, and no new board joins it)
// and deleting a team that has no tasks on any of its boards. Renaming, archiving and people are
// covered in teams.test.ts.
import { events, type Db } from '@rr/db';
import { type StoredEvent } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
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
let projectId: string;
let member: TestUser;
const cookies = {} as Record<'admin' | 'member' | 'otherAdmin', string>;
type Who = keyof typeof cookies;

type Reply = { status: number; body: any };

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function made(path: string, payload: unknown): Promise<any> {
  const res = await call('admin', 'POST', path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function eventsOfType(entityId: string, type: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, entityId), eq(events.type, type)))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

async function teamListed(who: Who, id: string): Promise<any> {
  const res = await call(who, 'GET', '/teams?limit=100');
  return res.body.items.find((team: any) => team.id === id);
}

/** A team with Márcio in it and one board. */
async function teamWithBoard(name: string): Promise<{ team: any; board: any }> {
  const team = await made('/teams', { name });
  await made(`/teams/${team.id}/members`, { userId: member.id });
  const board = await made('/boards', { name: `Quadro ${name}`, teamIds: [team.id] });
  return { team, board };
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  member = await createTestUser(db, admin, { role: 'member', name: 'Márcio' });
  const { admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' });
  for (const [who, user] of Object.entries({ admin, member, otherAdmin })) {
    cookies[who as Who] = await loginAs(app, user);
  }
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

describe('locking a team', () => {
  test('a new team is open; locking it is recorded in team.updated', async () => {
    const team = await made('/teams', { name: 'Comercial' });
    expect(team.isLocked).toBe(false);

    const res = await call('admin', 'PATCH', `/teams/${team.id}`, { isLocked: true });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.isLocked).toBe(true);
    const [updated] = await eventsOfType(team.id, 'team.updated');
    expect(updated!.payload).toEqual({ before: { isLocked: false }, after: { isLocked: true } });
  });

  test('a locked team’s boards take no new task and no new column (422 team_locked)', async () => {
    const { team, board } = await teamWithBoard('Financeiro');
    await call('admin', 'PATCH', `/teams/${team.id}`, { isLocked: true });

    const task = await call('admin', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Não entra',
    });
    const stage = await call('admin', 'POST', `/boards/${board.id}/stages`, { name: 'Nova' });

    expect(task.status).toBe(422);
    expect(task.body.error.code).toBe('team_locked');
    expect(stage.status).toBe(422);
    expect(stage.body.error.code).toBe('team_locked');
  });

  test('no new board joins a locked team; unlocking lets both in again', async () => {
    const { team, board } = await teamWithBoard('Jurídico');
    await call('admin', 'PATCH', `/teams/${team.id}`, { isLocked: true });

    const refused = await call('admin', 'POST', '/boards', { name: 'Outro', teamIds: [team.id] });
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('team_locked');

    await call('admin', 'PATCH', `/teams/${team.id}`, { isLocked: false });
    expect(
      (await call('admin', 'POST', '/boards', { name: 'Outro', teamIds: [team.id] })).status,
    ).toBe(201);
    expect(
      (
        await call('admin', 'POST', '/tasks', {
          boardId: board.id,
          projectId,
          title: 'Agora entra',
        })
      ).status,
    ).toBe(201);
  });

  test('tasks already on a locked team’s board can still be worked on', async () => {
    const { team, board } = await teamWithBoard('Compras');
    const task = await made('/tasks', { boardId: board.id, projectId, title: 'Já estava' });
    await call('admin', 'PATCH', `/teams/${team.id}`, { isLocked: true });

    const res = await call('admin', 'PATCH', `/tasks/${task.number}`, { title: 'Já estava, ok' });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  test('a member may not lock a team (403)', async () => {
    const team = await made('/teams', { name: 'Fechada' });

    expect((await call('member', 'PATCH', `/teams/${team.id}`, { isLocked: true })).status).toBe(
      403,
    );
  });
});

describe('the teams list', () => {
  test('tells managers whether a team has tasks; members are not told', async () => {
    const busy = await teamWithBoard('Ocupada');
    await made('/tasks', { boardId: busy.board.id, projectId, title: 'Fica' });
    const empty = await teamWithBoard('Livre');

    expect((await teamListed('admin', busy.team.id)).hasTasks).toBe(true);
    expect((await teamListed('admin', empty.team.id)).hasTasks).toBe(false);
    expect((await teamListed('member', busy.team.id)).hasTasks).toBeUndefined();
  });
});

describe('DELETE /teams/:id', () => {
  test('a team with a task on any of its boards is a 409, and nothing is written', async () => {
    const { team, board } = await teamWithBoard('Com tarefas');
    await made('/tasks', { boardId: board.id, projectId, title: 'Segura a equipe' });

    const res = await call('admin', 'DELETE', `/teams/${team.id}`);

    expect(res.status).toBe(409);
    expect(await teamListed('admin', team.id)).toBeDefined();
    expect(await eventsOfType(team.id, 'team.deleted')).toEqual([]);
  });

  test('deleting an empty team keeps its boards, closed to it; team.deleted keeps a snapshot', async () => {
    const { team, board } = await teamWithBoard('Temporária');

    const res = await call('admin', 'DELETE', `/teams/${team.id}`);

    expect(res.status).toBe(204);
    expect(await teamListed('admin', team.id)).toBeUndefined();
    expect((await call('admin', 'GET', `/boards/${board.id}`)).body.teamIds).toEqual([]);
    const [unlinked] = await eventsOfType(board.id, 'board.team_removed');
    expect(unlinked!.payload).toEqual({ before: { teamId: team.id } });
    const [deleted] = await eventsOfType(team.id, 'team.deleted');
    expect(deleted!.payload).toEqual({
      before: { name: 'Temporária', isArchived: false, isLocked: false },
      snapshot: {
        members: [{ userId: member.id, name: 'Márcio', isManager: false }],
        boards: [{ boardId: board.id, name: 'Quadro Temporária' }],
      },
    });
  });

  test('a member gets 403; another company’s admin gets 404', async () => {
    const team = await made('/teams', { name: 'Protegida' });

    expect((await call('member', 'DELETE', `/teams/${team.id}`)).status).toBe(403);
    expect((await call('otherAdmin', 'DELETE', `/teams/${team.id}`)).status).toBe(404);
    expect(await teamListed('admin', team.id)).toBeDefined();
  });
});
