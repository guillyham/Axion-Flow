// Quadros › ⋯ › Acesso › Equipes: a board is open to any number of teams, one tick at a time.
// Everyone in a ticked team sees the board; unticking hides it again (unless they are on its
// people list). Each tick or untick is one `board.team_added` / `board.team_removed`.
import { events, type Db } from '@rr/db';
import type { StoredEvent } from '@rr/shared';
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
const cookies = {} as Record<
  'admin' | 'webMember' | 'mobileMember' | 'plainMember' | 'other',
  string
>;
type Who = keyof typeof cookies;
const people = {} as Record<'webMember' | 'mobileMember' | 'plainMember', TestUser>;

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

async function made(path: string, payload: unknown, who: Who = 'admin'): Promise<any> {
  const res = await call(who, 'POST', path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function eventsOfType(boardId: string, type: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, boardId), eq(events.type, type)))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

/** Whether `who` finds the board in GET /boards and may open it. */
async function sees(who: Who, boardId: string): Promise<boolean> {
  const listed = await call(who, 'GET', '/boards?limit=100');
  const inList = listed.body.items.some((board: any) => board.id === boardId);
  const opened = (await call(who, 'GET', `/boards/${boardId}`)).status === 200;
  expect(inList).toBe(opened);
  return opened;
}

let web: any;
let mobile: any;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  projectId = await createTestProject(db, admin);
  people.webMember = await createTestUser(db, admin, { role: 'member', name: 'Wesley Web' });
  people.mobileMember = await createTestUser(db, admin, { role: 'member', name: 'Mara Mobile' });
  people.plainMember = await createTestUser(db, admin, {
    role: 'member',
    name: 'Paulo Sem Equipe',
  });
  const { admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' });
  cookies.admin = await loginAs(app, admin);
  cookies.other = await loginAs(app, otherAdmin);
  for (const who of ['webMember', 'mobileMember', 'plainMember'] as const) {
    cookies[who] = await loginAs(app, people[who]);
  }
  web = await made('/teams', { name: 'Desenvolvimento Web' });
  mobile = await made('/teams', { name: 'Desenvolvimento Mobile' });
  await made(`/teams/${web.id}/members`, { userId: people.webMember.id });
  await made(`/teams/${mobile.id}/members`, { userId: people.mobileMember.id });
});

afterAll(async () => {
  await t.close();
});

describe('ticking and unticking teams', () => {
  test('ticking two teams lets a member of each see the board; nobody else', async () => {
    const board = await made('/boards', { name: 'Sprint 150' });
    expect(board.teamIds).toEqual([]);
    expect(await sees('webMember', board.id)).toBe(false);

    const addedWeb = await call('admin', 'POST', `/boards/${board.id}/teams`, { teamId: web.id });
    const addedMobile = await call('admin', 'POST', `/boards/${board.id}/teams`, {
      teamId: mobile.id,
    });

    expect(addedWeb).toEqual({ status: 201, body: { boardId: board.id, teamId: web.id } });
    expect(addedMobile.status).toBe(201);
    expect((await call('admin', 'GET', `/boards/${board.id}`)).body.teamIds).toEqual([
      web.id,
      mobile.id,
    ]);
    expect(await sees('webMember', board.id)).toBe(true);
    expect(await sees('mobileMember', board.id)).toBe(true);
    expect(await sees('plainMember', board.id)).toBe(false);
    const added = await eventsOfType(board.id, 'board.team_added');
    expect(added.map((event) => event.payload)).toEqual([
      { after: { teamId: web.id } },
      { after: { teamId: mobile.id } },
    ]);
  });

  test('unticking one team hides the board from it and keeps it for the other', async () => {
    const board = await made('/boards', { name: 'Sprint 151', teamIds: [web.id, mobile.id] });

    const res = await call('admin', 'DELETE', `/boards/${board.id}/teams/${web.id}`);

    expect(res.status).toBe(204);
    expect(await sees('webMember', board.id)).toBe(false);
    expect(await sees('mobileMember', board.id)).toBe(true);
    const [removed] = await eventsOfType(board.id, 'board.team_removed');
    expect(removed!.payload).toEqual({ before: { teamId: web.id } });
    const listed = await call('admin', 'GET', '/boards?limit=100');
    const item = listed.body.items.find((candidate: any) => candidate.id === board.id);
    expect(item.teamIds).toEqual([mobile.id]);
  });

  test('someone on the people list keeps the board after their team is unticked', async () => {
    const board = await made('/boards', { name: 'Sprint 152', teamIds: [web.id] });
    await made(`/boards/${board.id}/members`, { userId: people.webMember.id });

    await call('admin', 'DELETE', `/boards/${board.id}/teams/${web.id}`);

    expect(await sees('webMember', board.id)).toBe(true);
  });

  test('a new board can start open to several teams, one board.team_added each', async () => {
    const board = await made('/boards', {
      name: 'Sprint 153',
      teamIds: [web.id, mobile.id, web.id],
    });

    expect(board.teamIds).toEqual([web.id, mobile.id]);
    const history = await eventsOfType(board.id, 'board.team_added');
    expect(history.map((event) => event.payload)).toEqual([
      { after: { teamId: web.id } },
      { after: { teamId: mobile.id } },
    ]);
    const [created] = await eventsOfType(board.id, 'board.created');
    expect(created!.payload).toEqual({
      after: {
        name: 'Sprint 153',
        isLocked: false,
        isSprint: false,
        sprintStartsOn: null,
        sprintEndsOn: null,
      },
    });
  });
});

describe('what is refused', () => {
  test('a team already ticked is a 409, and writes nothing', async () => {
    const board = await made('/boards', { name: 'Sprint 160', teamIds: [web.id] });

    const res = await call('admin', 'POST', `/boards/${board.id}/teams`, { teamId: web.id });

    expect(res.status).toBe(409);
    expect(await eventsOfType(board.id, 'board.team_added')).toHaveLength(1);
  });

  test('unticking a team the board is not open to is a 404', async () => {
    const board = await made('/boards', { name: 'Sprint 161' });

    const res = await call('admin', 'DELETE', `/boards/${board.id}/teams/${web.id}`);

    expect(res.status).toBe(404);
  });

  test('a team of another company is a 404, like one that does not exist', async () => {
    const board = await made('/boards', { name: 'Sprint 162' });
    const foreign = await made('/teams', { name: 'Alheia' }, 'other');

    const res = await call('admin', 'POST', `/boards/${board.id}/teams`, { teamId: foreign.id });

    expect(res.status).toBe(404);
    const created = await call('admin', 'POST', '/boards', {
      name: 'Sprint 163',
      teamIds: [foreign.id],
    });
    expect(created.status).toBe(404);
  });

  test('a locked team takes no new board (422 team_locked)', async () => {
    const locked = await made('/teams', { name: 'Trancada' });
    await call('admin', 'PATCH', `/teams/${locked.id}`, { isLocked: true });
    const board = await made('/boards', { name: 'Sprint 164' });

    const res = await call('admin', 'POST', `/boards/${board.id}/teams`, { teamId: locked.id });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('team_locked');
  });

  test('a member who does not administer the board gets 403 on a board it sees, 404 on one it does not', async () => {
    const seen = await made('/boards', { name: 'Sprint 165', teamIds: [web.id] });
    const hidden = await made('/boards', { name: 'Sprint 166' });

    const onSeen = await call('webMember', 'POST', `/boards/${seen.id}/teams`, {
      teamId: mobile.id,
    });
    const onHidden = await call('webMember', 'POST', `/boards/${hidden.id}/teams`, {
      teamId: web.id,
    });

    expect(onSeen.status).toBe(403);
    expect(onHidden.status).toBe(404);
  });

  test('PATCH /boards/:id no longer takes a team', async () => {
    const board = await made('/boards', { name: 'Sprint 167' });

    const res = await call('admin', 'PATCH', `/boards/${board.id}`, { teamId: web.id });

    expect(res.status).toBe(400);
  });
});

describe('a board shared by several teams', () => {
  test('locking one of its teams locks it for new tasks (422 team_locked)', async () => {
    const shared = await made('/teams', { name: 'Compartilhada' });
    const board = await made('/boards', { name: 'Sprint 170', teamIds: [web.id, shared.id] });
    await call('admin', 'PATCH', `/teams/${shared.id}`, { isLocked: true });

    const res = await call('admin', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Nova',
    });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('team_locked');
  });

  test('deleting a board names all its teams in board.deleted', async () => {
    const board = await made('/boards', { name: 'Sprint 171', teamIds: [web.id, mobile.id] });

    expect((await call('admin', 'DELETE', `/boards/${board.id}`)).status).toBe(204);

    const [deleted] = await eventsOfType(board.id, 'board.deleted');
    expect(deleted!.payload).toMatchObject({
      before: { name: 'Sprint 171', isLocked: false },
      snapshot: { teamNames: ['Desenvolvimento Mobile', 'Desenvolvimento Web'] },
    });
  });

  test('deleting a team closes its boards to it, and the other team keeps them', async () => {
    const leaving = await made('/teams', { name: 'De saída' });
    const board = await made('/boards', { name: 'Sprint 172', teamIds: [leaving.id, mobile.id] });

    expect((await call('admin', 'DELETE', `/teams/${leaving.id}`)).status).toBe(204);

    expect((await call('admin', 'GET', `/boards/${board.id}`)).body.teamIds).toEqual([mobile.id]);
    const [removed] = await eventsOfType(board.id, 'board.team_removed');
    expect(removed!.payload).toEqual({ before: { teamId: leaving.id } });
    expect(await sees('mobileMember', board.id)).toBe(true);
  });
});

describe('GET /boards/:id/people: who a task on the board can be assigned to', () => {
  test('a company admin not on its people list and a member of its team are both listed', async () => {
    const board = await made('/boards', { name: 'Sprint 180', teamIds: [web.id] });
    // Paulo becomes its admin, so Ana (company admin) can leave its people list.
    await made(`/boards/${board.id}/members`, { userId: people.plainMember.id, isAdmin: true });
    const left = await call('admin', 'DELETE', `/boards/${board.id}/members/${admin.id}`);
    expect(left.status).toBe(204);

    const res = await call('webMember', 'GET', `/boards/${board.id}/people`);

    expect(res.status).toBe(200);
    expect(res.body.userIds).toEqual(expect.arrayContaining([admin.id, people.webMember.id]));
    expect(res.body.userIds).not.toContain(people.mobileMember.id);
    const listed = (await call('admin', 'GET', `/boards/${board.id}`)).body.members;
    expect(listed.map((member: any) => member.userId)).not.toContain(admin.id);
  });

  test('those listed can be assigned; someone who does not see the board cannot', async () => {
    const board = await made('/boards', { name: 'Sprint 181', teamIds: [web.id] });

    const allowed = await call('admin', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Para a equipe',
      assigneeIds: [people.webMember.id, admin.id],
    });
    const refused = await call('admin', 'POST', '/tasks', {
      boardId: board.id,
      projectId,
      title: 'Para quem não vê',
      assigneeIds: [people.mobileMember.id],
    });

    expect(allowed.status).toBe(201);
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('invalid_assignee');
  });

  test('a board the actor cannot see is a 404', async () => {
    const hidden = await made('/boards', { name: 'Sprint 182' });

    expect((await call('webMember', 'GET', `/boards/${hidden.id}/people`)).status).toBe(404);
  });
});
