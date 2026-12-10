// The board card's ⋯ menu on Quadros: Bloquear / Desbloquear, Apagar and Acesso, plus "Criar
// novo" with its first members. Only the board's admins (and company admins) may use them; a board
// the person cannot see is a 404, never a 403. A locked board accepts nothing new (no task, no
// column) with a 422 `board_locked`, while the tasks already on it can still be worked on.
import { boardMembers, boards, boardStages, events, type Db } from '@rr/db';
import { BOARD_ACTION_PERMISSIONS } from '@rr/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { executeCommand } from '../commands/bus.js';
import { moveTask } from '../commands/tasks.js';
import {
  actorFor,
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
let adminCookie: string;
let otherCompanyCookie: string;
let projectId: string;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  const { admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' });
  adminCookie = await loginAs(app, admin);
  otherCompanyCookie = await loginAs(app, otherAdmin);
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

type Reply = { status: number; body: any };

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

/** A person of the company, logged in. */
async function person(role: TestUser['role']) {
  const user = await createTestUser(db, admin, { role });
  return { user, cookie: await loginAs(app, user) };
}

/** A new board made by the admin, with `members` on it (not admins). */
async function newBoard(name: string, members: TestUser[] = []): Promise<string> {
  const created = await call(adminCookie, 'POST', '/boards', { name });
  expect(created.status).toBe(201);
  for (const member of members) {
    const added = await call(adminCookie, 'POST', `/boards/${created.body.id}/members`, {
      userId: member.id,
    });
    expect(added.status).toBe(201);
  }
  return created.body.id;
}

function boardEvents(boardId: string, type: string) {
  return db
    .select()
    .from(events)
    .where(and(eq(events.entityId, boardId), eq(events.type, type)))
    .orderBy(asc(events.seq));
}

describe('Bloquear / Desbloquear', () => {
  test('a board admin locks a board, and the board and the event say so', async () => {
    const boardId = await newBoard('Para trancar');

    const locked = await call(adminCookie, 'PATCH', `/boards/${boardId}`, { isLocked: true });

    expect(locked.status).toBe(200);
    expect(locked.body.isLocked).toBe(true);
    const [row] = await db.select().from(boards).where(eq(boards.id, boardId));
    expect(row!.isLocked).toBe(true);
    const [event] = await boardEvents(boardId, 'board.updated');
    expect(event!.payload).toEqual({ before: { isLocked: false }, after: { isLocked: true } });
  });

  test('a locked board refuses new tasks and new columns with 422 board_locked', async () => {
    const boardId = await newBoard('Trancado');
    await call(adminCookie, 'PATCH', `/boards/${boardId}`, { isLocked: true });

    const task = await call(adminCookie, 'POST', '/tasks', { boardId, projectId, title: 'Nova' });
    const column = await call(adminCookie, 'POST', `/boards/${boardId}/stages`, {
      name: 'Trabalhando',
    });

    expect(task.status).toBe(422);
    expect(task.body.error.code).toBe('board_locked');
    expect(column.status).toBe(422);
    expect(column.body.error.code).toBe('board_locked');
  });

  test('a locked board refuses a clone made into it and a task moved into it', async () => {
    const lockedId = await newBoard('Destino trancado');
    const openId = await newBoard('Origem aberta');
    const task = await call(adminCookie, 'POST', '/tasks', {
      boardId: openId,
      projectId,
      title: 'Origem',
    });
    const lockedBoard = await call(adminCookie, 'GET', `/boards/${lockedId}`);
    const lockedBacklogId = lockedBoard.body.stages[0].id;
    await call(adminCookie, 'PATCH', `/boards/${lockedId}`, { isLocked: true });

    const clone = await call(adminCookie, 'POST', `/tasks/${task.body.number}/clone`, {
      boardId: lockedId,
      stageId: lockedBacklogId,
    });
    const move = executeCommand(db, { actor: actorFor(admin), now: new Date() }, moveTask, {
      number: task.body.number,
      boardId: lockedId,
      stageId: lockedBacklogId,
    });

    expect(clone.status).toBe(422);
    expect(clone.body.error.code).toBe('board_locked');
    await expect(move).rejects.toMatchObject({ code: 'board_locked', status: 422 });
  });

  test('the tasks already on a locked board can still be moved and edited', async () => {
    const boardId = await newBoard('Trancado com tarefa');
    const task = await call(adminCookie, 'POST', '/tasks', {
      boardId,
      projectId,
      title: 'Já existia',
    });
    const done = await call(adminCookie, 'POST', `/boards/${boardId}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    });
    await call(adminCookie, 'PATCH', `/boards/${boardId}`, { isLocked: true });

    const edited = await call(adminCookie, 'PATCH', `/tasks/${task.body.number}`, {
      title: 'Ainda dá para mexer',
    });
    const moved = await call(adminCookie, 'POST', `/tasks/${task.body.number}/move`, {
      stageId: done.body.id,
    });

    expect(edited.status).toBe(200);
    expect(moved.status).toBe(200);
  });

  test('an unlocked board takes new tasks again', async () => {
    const boardId = await newBoard('Destrancado');
    await call(adminCookie, 'PATCH', `/boards/${boardId}`, { isLocked: true });

    const unlocked = await call(adminCookie, 'PATCH', `/boards/${boardId}`, { isLocked: false });
    const task = await call(adminCookie, 'POST', '/tasks', { boardId, projectId, title: 'Voltou' });

    expect(unlocked.body.isLocked).toBe(false);
    expect(task.status).toBe(201);
  });

  test('a member of the board who is not its admin may not lock it (403)', async () => {
    const { user, cookie } = await person('member');
    const boardId = await newBoard('Do membro', [user]);

    const res = await call(cookie, 'PATCH', `/boards/${boardId}`, { isLocked: true });

    expect(res.status).toBe(403);
  });

  test('a board the person cannot see is a 404, also for another company', async () => {
    const { cookie } = await person('member');
    const boardId = await newBoard('Escondido');

    expect((await call(cookie, 'PATCH', `/boards/${boardId}`, { isLocked: true })).status).toBe(
      404,
    );
    expect(
      (await call(otherCompanyCookie, 'PATCH', `/boards/${boardId}`, { isLocked: true })).status,
    ).toBe(404);
  });
});

describe('Configurações › Geral: renaming', () => {
  test('a board admin renames a board, and the event keeps the old and new name', async () => {
    const boardId = await newBoard('Sprint 16');

    const renamed = await call(adminCookie, 'PATCH', `/boards/${boardId}`, {
      name: '  Sprint 161  ',
    });

    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe('Sprint 161');
    const [event] = await boardEvents(boardId, 'board.updated');
    expect(event!.payload).toEqual({
      before: { name: 'Sprint 16' },
      after: { name: 'Sprint 161' },
    });
  });

  test('an empty name is refused (400) and the board keeps its name', async () => {
    const boardId = await newBoard('Sem nome não');

    const refused = await call(adminCookie, 'PATCH', `/boards/${boardId}`, { name: '   ' });

    expect(refused.status).toBe(400);
    const [row] = await db.select().from(boards).where(eq(boards.id, boardId));
    expect(row!.name).toBe('Sem nome não');
  });

  test('a member of the board who is not its admin may not rename it (403)', async () => {
    const { user, cookie } = await person('member');
    const boardId = await newBoard('Só admins', [user]);

    const res = await call(cookie, 'PATCH', `/boards/${boardId}`, { name: 'Outro' });

    expect(res.status).toBe(403);
  });
});

describe('Apagar', () => {
  test('a board admin deletes a board with no tasks, and its history stays', async () => {
    const { user } = await person('member');
    const boardId = await newBoard('Vazio', [user]);

    const res = await call(adminCookie, 'DELETE', `/boards/${boardId}`);

    expect(res.status).toBe(204);
    expect(await db.select().from(boards).where(eq(boards.id, boardId))).toEqual([]);
    expect(await db.select().from(boardStages).where(eq(boardStages.boardId, boardId))).toEqual([]);
    expect(await db.select().from(boardMembers).where(eq(boardMembers.boardId, boardId))).toEqual(
      [],
    );
    const [deleted] = await boardEvents(boardId, 'board.deleted');
    expect(deleted!.payload).toMatchObject({
      before: { name: 'Vazio', isLocked: false },
      snapshot: {
        teamNames: [],
        stages: ['Backlog'],
        members: expect.arrayContaining([
          { userId: admin.id, name: admin.name, isAdmin: true },
          { userId: user.id, name: user.name, isAdmin: false },
        ]),
      },
    });
    expect((await boardEvents(boardId, 'board.created')).length).toBe(1);
    expect((await call(adminCookie, 'GET', `/boards/${boardId}`)).status).toBe(404);
  });

  test('a board that still has tasks is not deleted (409)', async () => {
    const boardId = await newBoard('Com tarefa');
    await call(adminCookie, 'POST', '/tasks', { boardId, projectId, title: 'Ainda aqui' });

    const res = await call(adminCookie, 'DELETE', `/boards/${boardId}`);

    expect(res.status).toBe(409);
    expect(await db.select().from(boards).where(eq(boards.id, boardId))).toHaveLength(1);
  });

  test('only the board admins may delete it: 403 for a member, 404 for a stranger', async () => {
    const { user, cookie } = await person('member');
    const { cookie: strangerCookie } = await person('member');
    const boardId = await newBoard('Protegido', [user]);

    expect((await call(cookie, 'DELETE', `/boards/${boardId}`)).status).toBe(403);
    expect((await call(strangerCookie, 'DELETE', `/boards/${boardId}`)).status).toBe(404);
  });
});

describe('Acesso', () => {
  test('a board admin takes a person off the board, who then no longer sees it', async () => {
    const { user, cookie } = await person('member');
    const boardId = await newBoard('Acesso', [user]);
    expect((await call(cookie, 'GET', `/boards/${boardId}`)).status).toBe(200);

    const res = await call(adminCookie, 'DELETE', `/boards/${boardId}/members/${user.id}`);

    expect(res.status).toBe(204);
    expect((await call(cookie, 'GET', `/boards/${boardId}`)).status).toBe(404);
    const [removed] = await boardEvents(boardId, 'board.member_removed');
    expect(removed!.payload).toEqual({ before: { userId: user.id, isAdmin: false } });
  });

  test('the last admin of a board cannot be taken off (409)', async () => {
    const boardId = await newBoard('Um admin só');

    const res = await call(adminCookie, 'DELETE', `/boards/${boardId}/members/${admin.id}`);

    expect(res.status).toBe(409);
  });

  test('somebody who is not on the board is a 404', async () => {
    const { user } = await person('member');
    const boardId = await newBoard('Sem ele');

    const res = await call(adminCookie, 'DELETE', `/boards/${boardId}/members/${user.id}`);

    expect(res.status).toBe(404);
  });
});

describe('Criar novo and the list', () => {
  test('a new board can start with its members, each added with an event', async () => {
    const { user, cookie } = await person('member');

    const res = await call(adminCookie, 'POST', '/boards', {
      name: 'Com gente',
      memberIds: [user.id],
    });

    expect(res.status).toBe(201);
    expect(res.body.members).toEqual(
      expect.arrayContaining([
        { userId: admin.id, isAdmin: true },
        { userId: user.id, isAdmin: false },
      ]),
    );
    expect((await call(cookie, 'GET', `/boards/${res.body.id}`)).status).toBe(200);
    expect((await boardEvents(res.body.id, 'board.member_added')).length).toBe(2);
  });

  test('the list says what the person may do on each board, and whether it has tasks to whoever may delete it', async () => {
    const { user, cookie } = await person('member');
    const emptyId = await newBoard('Lista vazia', [user]);
    const busyId = await newBoard('Lista ocupada', [user]);
    await call(adminCookie, 'POST', '/tasks', { boardId: busyId, projectId, title: 'Uma' });
    await call(adminCookie, 'PATCH', `/boards/${emptyId}`, { isLocked: true });

    const asAdmin = await call(adminCookie, 'GET', '/boards?limit=100');
    const asMember = await call(cookie, 'GET', '/boards?limit=100');

    const adminView = (id: string) => asAdmin.body.items.find((board: any) => board.id === id);
    const memberView = (id: string) => asMember.body.items.find((board: any) => board.id === id);
    const everyAction = [...BOARD_ACTION_PERMISSIONS];
    expect(adminView(emptyId)).toMatchObject({ isLocked: true, hasTasks: false });
    expect(adminView(emptyId).allowedBoardActions).toEqual(everyAction);
    expect(adminView(busyId)).toMatchObject({ isLocked: false, hasTasks: true });
    expect(memberView(emptyId)).toMatchObject({ isLocked: true, allowedBoardActions: [] });
    expect(memberView(busyId).hasTasks).toBeUndefined();
  });

  // Regression: the new-task form's Quadro listed locked boards, and saving then failed with
  // board_locked. The list says which boards take new tasks, so the form can leave the rest out.
  test('the list says whether each board takes new tasks: not when it or any of its teams is locked', async () => {
    const openId = await newBoard('Aceita tarefas');
    const lockedId = await newBoard('Quadro bloqueado');
    await call(adminCookie, 'PATCH', `/boards/${lockedId}`, { isLocked: true });
    const teamBoardId = await newBoard('Quadro de equipe bloqueada');
    const twoTeamsBoardId = await newBoard('Quadro de duas equipes, uma bloqueada');
    const lockedTeam = await call(adminCookie, 'POST', '/teams', { name: 'Equipe bloqueada' });
    const openTeam = await call(adminCookie, 'POST', '/teams', { name: 'Equipe aberta' });
    const openTo = (boardId: string, teamId: string) =>
      call(adminCookie, 'POST', `/boards/${boardId}/teams`, { teamId });
    await openTo(teamBoardId, lockedTeam.body.id);
    await openTo(twoTeamsBoardId, openTeam.body.id);
    await openTo(twoTeamsBoardId, lockedTeam.body.id);
    await call(adminCookie, 'PATCH', `/teams/${lockedTeam.body.id}`, { isLocked: true });

    const list = await call(adminCookie, 'GET', '/boards?limit=100');

    const view = (id: string) => list.body.items.find((board: any) => board.id === id);
    expect(view(openId).acceptsNewTasks).toBe(true);
    expect(view(lockedId).acceptsNewTasks).toBe(false);
    expect(view(teamBoardId).acceptsNewTasks).toBe(false);
    expect(view(twoTeamsBoardId).acceptsNewTasks).toBe(false);
  });
});
