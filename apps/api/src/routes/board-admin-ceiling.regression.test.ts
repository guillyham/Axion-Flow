// "Os que administra" is a limit only while being a board's admin is not there for the taking
// (review of 2026-12-11). Membros do quadro at "todos" adds people to every board one sees, and
// nothing stopped its holder from adding themself as an admin: their Configurar, Etapas, Regras and
// Excluir quadros at "os que administra" then held on that board too. Now only an admin of the
// board, or an administrator, makes somebody its admin, and never with more than they have there.
import type { PermissionKey, PermissionReach } from '@rr/shared';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

type Reply = { status: number; body: any };
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
type Reaches = Partial<Record<PermissionKey, PermissionReach>>;

let t: TestApp;
let admin: TestUser;
let adminCookie: string;
/** Has Membros do quadro at "todos" and Etapas at "os que administra". */
let person: TestUser;
let cookie: string;

let sequence = 0;
const unique = (prefix: string) => `${prefix} ${++sequence}`;

async function call(who: string, method: Method, path: string, payload?: object): Promise<Reply> {
  const res = await t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie: who },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function asAdmin(method: Method, path: string, payload?: object) {
  const res = await call(adminCookie, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

const newPerson = () => createTestUser(t.db, admin, { role: 'member' });

async function personWith(grants: PermissionKey[], reaches: Reaches): Promise<TestUser> {
  const someone = await newPerson();
  const profile = { name: unique('Perfil'), grants, reaches };
  const { id: profileId } = await asAdmin('POST', '/permission-profiles', profile);
  await asAdmin('PATCH', `/users/${someone.id}`, { profileId });
  return someone;
}

/** A board the person is on, as one of its admins or not; the administrator always is one. */
async function boardWithPerson(isAdmin: boolean): Promise<string> {
  const board = await asAdmin('POST', '/boards', { name: unique('Quadro') });
  await asAdmin('POST', `/boards/${board.id}/members`, { userId: person.id, isAdmin });
  return board.id;
}

const addStage = (boardId: string) =>
  call(cookie, 'POST', `/boards/${boardId}/stages`, { name: unique('Etapa') });

function expectBoardAdminOnly(reply: Reply) {
  expect(reply.status, JSON.stringify(reply.body)).toBe(403);
  expect(reply.body.error.details).toEqual({ reason: 'board_admin_only' });
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ admin } = await seedCompany(t.db));
  adminCookie = await loginAs(t.app, admin);
  person = await personWith(['boards.manage_members', 'boards.edit_stages'], {
    'boards.manage_members': 'all',
    'boards.edit_stages': 'administered',
  });
  cookie = await loginAs(t.app, person);
});

afterAll(async () => {
  await t.close();
});

test('nobody takes themself off a board to come back as its admin', async () => {
  const boardId = await boardWithPerson(false);
  expect((await call(cookie, 'DELETE', `/boards/${boardId}/members/${person.id}`)).status).toBe(
    204,
  );
  // Still sees the board, through a team.
  const team = await asAdmin('POST', '/teams', { name: unique('Equipe') });
  await asAdmin('POST', `/teams/${team.id}/members`, { userId: person.id });
  await asAdmin('POST', `/boards/${boardId}/teams`, { teamId: team.id });
  const members = `/boards/${boardId}/members`;

  expectBoardAdminOnly(await call(cookie, 'POST', members, { userId: person.id, isAdmin: true }));

  // Coming back as anybody else is fine, and gives none of the lines at "os que administra".
  expect((await call(cookie, 'POST', members, { userId: person.id })).status).toBe(201);
  expect((await addStage(boardId)).status).toBe(403);
});

test('nobody who does not administer the board makes somebody else its admin', async () => {
  const boardId = await boardWithPerson(false);
  const members = `/boards/${boardId}/members`;
  const other = await newPerson();

  expectBoardAdminOnly(await call(cookie, 'POST', members, { userId: other.id, isAdmin: true }));

  expect((await call(cookie, 'POST', members, { userId: other.id })).status).toBe(201);
});

test('an admin of the board makes another one who gets nothing they do not have there', async () => {
  const boardId = await boardWithPerson(true);
  const other = await personWith(['boards.edit_stages'], { 'boards.edit_stages': 'administered' });

  const added = await call(cookie, 'POST', `/boards/${boardId}/members`, {
    userId: other.id,
    isAdmin: true,
  });

  expect(added.status, JSON.stringify(added.body)).toBe(201);
  expect(added.body.isAdmin).toBe(true);
});

test('an admin of the board does not make one who would do there what they cannot', async () => {
  const boardId = await boardWithPerson(true);
  const other = await personWith(['boards.archive'], { 'boards.archive': 'administered' });
  const members = `/boards/${boardId}/members`;

  const refused = await call(cookie, 'POST', members, { userId: other.id, isAdmin: true });

  expect(refused.status, JSON.stringify(refused.body)).toBe(403);
  expect(refused.body.error.details).toEqual({
    reason: 'administrator_only',
    permission: 'boards.archive',
  });
  // Switches at "todos" are theirs on every board already: being its admin adds nothing.
  const anywhere = await personWith(['boards.archive'], { 'boards.archive': 'all' });
  const added = await call(cookie, 'POST', members, { userId: anywhere.id, isAdmin: true });
  expect(added.status, JSON.stringify(added.body)).toBe(201);
});

test('an administrator makes anybody the admin of any board, themself included', async () => {
  const boardId = await boardWithPerson(true);
  const members = `/boards/${boardId}/members`;
  await asAdmin('DELETE', `${members}/${admin.id}`);

  const added = await call(adminCookie, 'POST', members, { userId: admin.id, isAdmin: true });

  expect(added.status, JSON.stringify(added.body)).toBe(201);
});
