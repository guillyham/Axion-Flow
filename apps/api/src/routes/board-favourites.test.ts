// Favourite boards (★ in the board switcher): each person's own, kept in `board_favourites` and
// written through commands with events. Starring a board the person cannot see is a 404, never a
// 403; taking a star off works even after the person lost access to the board.
import { boardFavourites, boardMembers, boards, boardStages, events, users, type Db } from '@rr/db';
import { and, asc, eq } from 'drizzle-orm';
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
let adminCookie: string;
let otherCompanyCookie: string;

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  const { admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' });
  adminCookie = await loginAs(app, admin);
  otherCompanyCookie = await loginAs(app, otherAdmin);
});

afterAll(async () => {
  await t.close();
});

type Reply = { status: number; body: any };

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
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

/** A fresh manager (managers may create boards) with a board of their own. */
async function managerWithBoard(name: string) {
  const user = await createTestUser(db, admin, { role: 'manager' });
  const cookie = await loginAs(app, user);
  const board = await call(cookie, 'POST', '/boards', { name });
  expect(board.status).toBe(201);
  return { user, cookie, boardId: board.body.id as string };
}

async function favouriteIds(cookie: string): Promise<string[]> {
  const res = await call(cookie, 'GET', '/me/board-favourites');
  expect(res.status).toBe(200);
  return res.body.boardIds;
}

function favouriteEvents(userId: string) {
  return db
    .select()
    .from(events)
    .where(and(eq(events.entityType, 'user'), eq(events.entityId, userId)))
    .orderBy(asc(events.seq));
}

test('a person starts with no favourite boards', async () => {
  const { cookie } = await managerWithBoard('Sem estrela');
  expect(await favouriteIds(cookie)).toEqual([]);
});

test('starring a board adds it to the person’s favourites, with an event', async () => {
  const { user, cookie, boardId } = await managerWithBoard('Com estrela');

  const res = await call(cookie, 'PUT', `/me/board-favourites/${boardId}`);

  expect(res.status).toBe(204);
  expect(await favouriteIds(cookie)).toEqual([boardId]);
  const rows = (await favouriteEvents(user.id)).filter(
    (row) => row.type === 'user.board_favourited',
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]!.payload).toEqual({ after: { boardId } });
});

test('starring it again changes nothing and writes no event', async () => {
  const { user, cookie, boardId } = await managerWithBoard('Estrela dupla');
  await call(cookie, 'PUT', `/me/board-favourites/${boardId}`);

  const again = await call(cookie, 'PUT', `/me/board-favourites/${boardId}`);

  expect(again.status).toBe(204);
  expect(await favouriteIds(cookie)).toEqual([boardId]);
  const rows = (await favouriteEvents(user.id)).filter(
    (row) => row.type === 'user.board_favourited',
  );
  expect(rows).toHaveLength(1);
});

test('removing the star takes the board out, with an event', async () => {
  const { user, cookie, boardId } = await managerWithBoard('Estrela removida');
  await call(cookie, 'PUT', `/me/board-favourites/${boardId}`);

  const res = await call(cookie, 'DELETE', `/me/board-favourites/${boardId}`);

  expect(res.status).toBe(204);
  expect(await favouriteIds(cookie)).toEqual([]);
  const removed = (await favouriteEvents(user.id)).filter(
    (row) => row.type === 'user.board_unfavourited',
  );
  expect(removed).toHaveLength(1);
  expect(removed[0]!.payload).toEqual({ before: { boardId } });
});

test('removing a star that is not there changes nothing and writes no event', async () => {
  const { user, cookie, boardId } = await managerWithBoard('Sem estrela para tirar');
  await call(cookie, 'PUT', `/me/board-favourites/${boardId}`);
  await call(cookie, 'DELETE', `/me/board-favourites/${boardId}`);

  const again = await call(cookie, 'DELETE', `/me/board-favourites/${boardId}`);

  expect(again.status).toBe(204);
  const removed = (await favouriteEvents(user.id)).filter(
    (row) => row.type === 'user.board_unfavourited',
  );
  expect(removed).toHaveLength(1);
});

test('someone who lost access to a board can still take its star off, and it stays off', async () => {
  const owner = await managerWithBoard('Quadro que deixou de ver');
  const member = await createTestUser(db, admin, { role: 'member' });
  const memberCookie = await loginAs(app, member);
  const added = await call(owner.cookie, 'POST', `/boards/${owner.boardId}/members`, {
    userId: member.id,
  });
  expect(added.status).toBe(201);
  await call(memberCookie, 'PUT', `/me/board-favourites/${owner.boardId}`);
  const membership = and(
    eq(boardMembers.boardId, owner.boardId),
    eq(boardMembers.userId, member.id),
  );
  // There is no "remove board member" command yet; this is what one would do.
  await db.delete(boardMembers).where(membership);

  const res = await call(memberCookie, 'DELETE', `/me/board-favourites/${owner.boardId}`);

  expect(res.status).toBe(204);
  const rows = await db.select().from(boardFavourites).where(eq(boardFavourites.userId, member.id));
  expect(rows).toEqual([]);
  // Access back: the board is not starred again.
  await call(owner.cookie, 'POST', `/boards/${owner.boardId}/members`, { userId: member.id });
  expect(await favouriteIds(memberCookie)).toEqual([]);
});

test('removing a star from a board that is not in the company is a 404', async () => {
  const { boardId } = await managerWithBoard('Quadro da primeira empresa');

  const otherCompany = await call(otherCompanyCookie, 'DELETE', `/me/board-favourites/${boardId}`);
  const unknown = await call(adminCookie, 'DELETE', '/me/board-favourites/not-an-id');

  expect(otherCompany.status).toBe(404);
  expect(unknown.status).toBe(404);
});

test('favourites belong to each person', async () => {
  const first = await managerWithBoard('Estrela de um');
  await call(first.cookie, 'PUT', `/me/board-favourites/${first.boardId}`);

  expect(await favouriteIds(adminCookie)).not.toContain(first.boardId);
  expect(await favouriteIds(first.cookie)).toEqual([first.boardId]);
});

test('a board the person cannot see is a 404, and is never stored', async () => {
  const { boardId } = await managerWithBoard('Quadro de outro gerente');
  const member = await createTestUser(db, admin, { role: 'member' });
  const memberCookie = await loginAs(app, member);

  expect((await call(memberCookie, 'PUT', `/me/board-favourites/${boardId}`)).status).toBe(404);
  expect((await call(otherCompanyCookie, 'PUT', `/me/board-favourites/${boardId}`)).status).toBe(
    404,
  );
  expect((await call(memberCookie, 'PUT', '/me/board-favourites/not-an-id')).status).toBe(404);
  expect(await favouriteIds(memberCookie)).toEqual([]);
});

test('the rows go when the board is deleted', async () => {
  const { cookie, boardId } = await managerWithBoard('Quadro que some');
  await call(cookie, 'PUT', `/me/board-favourites/${boardId}`);
  // There is no board delete command yet; this is what one would do in the end.
  await db.delete(boardStages).where(eq(boardStages.boardId, boardId));
  await db.delete(boardMembers).where(eq(boardMembers.boardId, boardId));
  await db.delete(boards).where(eq(boards.id, boardId));
  const left = await db.select().from(boardFavourites).where(eq(boardFavourites.boardId, boardId));
  expect(left).toEqual([]);
});

test('the rows go when the person is deleted', async () => {
  const { boardId } = await managerWithBoard('Quadro de quem sai');
  // Nobody else has rows pointing at this person: no login, no board, no events of their own.
  const leaving = await createTestUser(db, admin, { role: 'member' });
  await db.insert(boardFavourites).values({ userId: leaving.id, boardId, createdAt: new Date() });

  await db.delete(users).where(eq(users.id, leaving.id));

  const left = await db
    .select()
    .from(boardFavourites)
    .where(eq(boardFavourites.userId, leaving.id));
  expect(left).toEqual([]);
});
