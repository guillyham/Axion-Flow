// Permission profiles (spec §23) through `/api/v1/permission-profiles` and `/auth/me`: the
// built-in profiles every company starts with, creating, copying, editing, deleting and binding
// profiles, the safety rules, the events each change writes, and a change applying at once.
import { events, permissionProfileGrants, type Db } from '@rr/db';
import {
  DEFAULT_GRANTS,
  newId,
  permissionKeyList,
  widestReach,
  type StoredEvent,
} from '@rr/shared';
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
let member: TestUser;
let manager: TestUser;
let projectId: string;
const cookies = {} as Record<'admin' | 'member' | 'manager' | 'otherAdmin', string>;
type Who = keyof typeof cookies;

type Reply = { status: number; body: any };

async function call(
  who: Who,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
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

async function ok(
  who: Who,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  payload?: unknown,
) {
  const res = await call(who, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function eventsOf(entityId: string, type: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.entityId, entityId), eq(events.type, type)))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

async function profiles(): Promise<any[]> {
  return (await ok('admin', 'GET', '/permission-profiles')).items;
}

async function builtIn(role: string): Promise<any> {
  return (await profiles()).find((profile) => profile.builtInRole === role);
}

let sequence = 0;
const unique = (prefix: string) => `${prefix} ${++sequence}`;

/** Every switch that has a reach, at its widest: what Administrador has. */
function everyReachAtItsWidest(): Record<string, string> {
  const reaches: Record<string, string> = {};
  for (const key of permissionKeyList) {
    const widest = widestReach(key);
    if (widest !== null) reaches[key] = widest;
  }
  return reaches;
}

/** A person bound to a new profile with these switches and reaches, made by the administrator. */
async function personWith(grants: string[], reaches: Record<string, string> = {}) {
  const profile = await ok('admin', 'POST', '/permission-profiles', {
    name: unique('Delegado'),
    grants,
    reaches,
  });
  const person = await createTestUser(db, admin, { role: 'member' });
  await ok('admin', 'PUT', `/permission-profiles/${profile.id}/people`, { userIds: [person.id] });
  return { profile, cookie: await loginAs(app, person) };
}

async function patchAs(cookie: string, profileId: string, payload: object) {
  const res = await app.inject({
    method: 'PATCH',
    url: `/api/v1/permission-profiles/${profileId}`,
    headers: { cookie },
    payload,
  });
  return { status: res.statusCode, body: res.json() };
}

beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  db = t.db;
  ({ admin, member } = await seedCompany(db));
  manager = await createTestUser(db, admin, { role: 'manager', name: 'Gil Gestor' });
  const other = await seedCompany(db, { name: 'Outra empresa' });
  cookies.admin = await loginAs(app, admin);
  cookies.member = await loginAs(app, member);
  cookies.manager = await loginAs(app, manager);
  cookies.otherAdmin = await loginAs(app, other.admin);
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t?.close();
});

describe('the built-in profiles', () => {
  test('a new company has Administrador, Gestor, Membro and Convidado, in that order', async () => {
    const list = await profiles();
    expect(list.map((profile) => [profile.name, profile.builtInRole, profile.isLocked])).toEqual([
      ['Administrador (P.O.)', 'admin', true],
      ['Gestor', 'manager', false],
      ['Membro', 'member', false],
      ['Convidado', 'guest', false],
    ]);
  });

  test('Administrador has every permission; the others their role’s defaults', async () => {
    expect((await builtIn('admin')).grants).toEqual([...permissionKeyList]);
    expect((await builtIn('manager')).grants).toEqual(
      permissionKeyList.filter((key) => DEFAULT_GRANTS.manager.some((grant) => grant.key === key)),
    );
    expect((await builtIn('guest')).grants).toEqual([]);
  });

  test('each person is bound to the built-in profile of their role', async () => {
    expect((await builtIn('admin')).people).toEqual([{ id: admin.id, name: admin.name }]);
    expect((await builtIn('manager')).people.map((p: any) => p.id)).toEqual([manager.id]);
    expect((await builtIn('member')).people.map((p: any) => p.id)).toContain(member.id);
  });

  test('another company’s profiles are not listed', async () => {
    const mine = await profiles();
    const theirs = (await ok('otherAdmin', 'GET', '/permission-profiles')).items;
    const mineIds = new Set(mine.map((profile) => profile.id));
    expect(theirs.some((profile: any) => mineIds.has(profile.id))).toBe(false);
    const res = await call('otherAdmin', 'PATCH', `/permission-profiles/${mine[1].id}`, {
      name: 'Invadido',
    });
    expect(res.status).toBe(404);
  });
});

test('someone who neither manages nor binds profiles does not see them: 404', async () => {
  expect((await call('member', 'GET', '/permission-profiles')).status).toBe(404);
  expect((await call('manager', 'GET', '/permission-profiles')).status).toBe(404);
});

test('/auth/me shows the person’s own profile and everything it allows', async () => {
  const me = await ok('member', 'GET', '/auth/me');
  expect(me.profile).toEqual({
    id: (await builtIn('member')).id,
    name: 'Membro',
    isAdministrator: false,
    permissions: permissionKeyList.filter((key) =>
      DEFAULT_GRANTS.member.some((grant) => grant.key === key),
    ),
    // Stored without a reach, so at its widest.
    reaches: {
      'boards.edit_settings': 'administered',
      'boards.edit_stages': 'administered',
      'boards.manage_members': 'administered',
      'boards.manage_rules': 'administered',
      'tasks.edit': 'all',
      'tasks.delete': 'all',
      'tasks.assign': 'all',
    },
  });
  const administrator = (await ok('admin', 'GET', '/auth/me')).profile;
  expect(administrator.permissions).toEqual([...permissionKeyList]);
  expect(administrator.reaches).toEqual(everyReachAtItsWidest());
});

describe('creating and copying', () => {
  test('a new profile starts with the switches sent, and writes its event', async () => {
    const created = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Financeiro'),
      description: 'Só relatórios',
      grants: ['reports.company', 'tasks.create', 'reports.company'],
    });
    expect(created).toMatchObject({ builtInRole: null, isLocked: false, people: [] });
    expect(created.grants).toEqual(['tasks.create', 'reports.company']);
    const [event] = await eventsOf(created.id, 'permission_profile.created');
    expect(event?.payload).toEqual({
      after: {
        name: created.name,
        description: 'Só relatórios',
        grants: ['tasks.create', 'reports.company'],
        builtInRole: null,
      },
    });
  });

  test('"Copiar" starts with the switches of the profile it copies', async () => {
    const gestor = await builtIn('manager');
    const copy = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Gestor júnior'),
      copyOfProfileId: gestor.id,
    });
    expect(copy.grants).toEqual(gestor.grants);
    expect(copy.reaches).toEqual(gestor.reaches);
    const [event] = await eventsOf(copy.id, 'permission_profile.created');
    expect(event?.payload).toMatchObject({ copyOfProfileId: gestor.id });
  });

  test('a new profile with no switches sent starts with the four board-admin lines', async () => {
    const created = await ok('admin', 'POST', '/permission-profiles', { name: unique('Novo') });
    const boardAdminLines = [
      'boards.edit_settings',
      'boards.edit_stages',
      'boards.manage_members',
      'boards.manage_rules',
    ];
    expect(created.grants).toEqual(boardAdminLines);
    expect(created.reaches).toEqual(
      Object.fromEntries(boardAdminLines.map((key) => [key, 'administered'])),
    );
  });

  test('someone without the board-admin lines starts a new profile without them', async () => {
    const { cookie } = await personWith(['people.manage_profiles']);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/permission-profiles',
      headers: { cookie },
      payload: { name: unique('Em branco') },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().grants).toEqual([]);
  });

  test('the reaches sent are kept, and the event carries them', async () => {
    const created = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Com alcance'),
      grants: ['tasks.delete', 'tasks.reopen'],
      reaches: { 'tasks.delete': 'team' },
    });
    expect(created.reaches).toEqual({ 'tasks.delete': 'team' });
    const [event] = await eventsOf(created.id, 'permission_profile.created');
    expect(event?.payload).toMatchObject({
      after: { grants: ['tasks.delete', 'tasks.reopen'], reaches: { 'tasks.delete': 'team' } },
    });
  });

  test('a switch sent without its reach gets the administrator’s own, the widest', async () => {
    const created = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Sem alcance'),
      grants: ['tasks.delete'],
    });
    expect(created.reaches).toEqual({ 'tasks.delete': 'all' });
  });

  test('a name the company already has → 409', async () => {
    const res = await call('admin', 'POST', '/permission-profiles', { name: 'Gestor' });
    expect(res.status).toBe(409);
  });

  test('an unknown permission key → 400', async () => {
    const res = await call('admin', 'POST', '/permission-profiles', {
      name: unique('Errado'),
      grants: ['tarefas.create'],
    });
    expect(res.status).toBe(400);
  });

  test('the key of company rules, gone from the catalogue, is unknown too: 400', async () => {
    const created = await call('admin', 'POST', '/permission-profiles', {
      name: unique('Regras da empresa'),
      grants: ['automations.company_rules'],
    });
    expect(created.status).toBe(400);
    const profile = await ok('admin', 'POST', '/permission-profiles', { name: unique('Cópia') });
    const edited = await call('admin', 'PATCH', `/permission-profiles/${profile.id}`, {
      grants: ['lists.tags', 'automations.company_rules'],
    });
    expect(edited.status).toBe(400);
  });

  test('a stored grant of company rules is left out of the profile and of what it allows', async () => {
    const { profile, cookie } = await personWith(['lists.tags']);
    await db.insert(permissionProfileGrants).values({
      profileId: profile.id,
      companyId: admin.companyId,
      permissionKey: 'automations.company_rules',
      createdAt: new Date(),
    });

    const listed = (await profiles()).find(({ id }) => id === profile.id);
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } });

    expect(listed.grants).toEqual(['lists.tags']);
    expect(me.json().profile.permissions).toEqual(['lists.tags']);
  });
});

describe('editing', () => {
  test('switching one off applies at once to the people bound to it', async () => {
    const profile = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Equipe de campo'),
      grants: ['tasks.create', 'tasks.reopen'],
    });
    const person = await createTestUser(db, admin, { role: 'member' });
    await ok('admin', 'PUT', `/permission-profiles/${profile.id}/people`, { userIds: [person.id] });
    const cookie = await loginAs(app, person);
    const board = await ok('admin', 'POST', '/boards', { name: unique('Campo') });
    await ok('admin', 'POST', `/boards/${board.id}/members`, { userId: person.id });
    const create = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/tasks',
        headers: { cookie },
        payload: { boardId: board.id, projectId, title: unique('Visita') },
      });
    expect((await create()).statusCode).toBe(201);

    await ok('admin', 'PATCH', `/permission-profiles/${profile.id}`, {
      grants: ['tasks.reopen'],
    });
    const refused = await create();
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.details).toEqual({ permission: 'tasks.create' });

    const [event] = await eventsOf(profile.id, 'permission_profile.updated');
    expect(event?.payload).toEqual({
      before: { grants: ['tasks.create', 'tasks.reopen'] },
      after: { grants: ['tasks.reopen'] },
    });
  });

  test('the same switches again change nothing and write nothing', async () => {
    const profile = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Igual'),
      grants: ['lists.tags'],
    });
    await ok('admin', 'PATCH', `/permission-profiles/${profile.id}`, { grants: ['lists.tags'] });
    expect(await eventsOf(profile.id, 'permission_profile.updated')).toEqual([]);
  });

  test('switches sent without reaches keep the stored ones; a newly on one gets the actor’s own', async () => {
    const target = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Alvo'),
      grants: ['tasks.delete', 'people.edit'],
      reaches: { 'tasks.delete': 'own', 'people.edit': 'team' },
    });
    const { cookie } = await personWith(['people.manage_profiles', 'time.see_others'], {
      'time.see_others': 'team',
    });

    const res = await patchAs(cookie, target.id, {
      grants: ['tasks.delete', 'people.edit', 'time.see_others'],
    });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.reaches).toEqual({
      'tasks.delete': 'own',
      'people.edit': 'team',
      'time.see_others': 'team',
    });
    const [event] = await eventsOf(target.id, 'permission_profile.updated');
    expect(event?.payload).toEqual({
      before: {
        grants: ['tasks.delete', 'people.edit'],
        reaches: { 'tasks.delete': 'own', 'people.edit': 'team' },
      },
      after: {
        grants: ['tasks.delete', 'time.see_others', 'people.edit'],
        reaches: { 'tasks.delete': 'own', 'people.edit': 'team', 'time.see_others': 'team' },
      },
    });
  });

  test('an administrator turning a switch on gives it the widest reach', async () => {
    const target = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Alvo amplo'),
      grants: ['lists.tags'],
    });
    const updated = await ok('admin', 'PATCH', `/permission-profiles/${target.id}`, {
      grants: ['lists.tags', 'tasks.assign'],
    });
    expect(updated.reaches).toEqual({ 'tasks.assign': 'all' });
  });

  test('only the reach changes: the event carries the reaches alone', async () => {
    const target = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Só alcance'),
      grants: ['tasks.delete'],
      reaches: { 'tasks.delete': 'all' },
    });
    const updated = await ok('admin', 'PATCH', `/permission-profiles/${target.id}`, {
      reaches: { 'tasks.delete': 'team' },
    });
    expect(updated.reaches).toEqual({ 'tasks.delete': 'team' });
    const [event] = await eventsOf(target.id, 'permission_profile.updated');
    expect(event?.payload).toEqual({
      before: { reaches: { 'tasks.delete': 'all' } },
      after: { reaches: { 'tasks.delete': 'team' } },
    });
  });

  test('a reach wider than the actor’s own: 403 administrator_only; as wide is allowed', async () => {
    const target = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Alvo excluir'),
      grants: ['lists.tags'],
    });
    const { cookie } = await personWith(['people.manage_profiles', 'tasks.delete'], {
      'tasks.delete': 'team',
    });

    const wider = await patchAs(cookie, target.id, {
      grants: ['lists.tags', 'tasks.delete'],
      reaches: { 'tasks.delete': 'all' },
    });
    expect(wider.status).toBe(403);
    expect(wider.body.error.details).toEqual({
      reason: 'administrator_only',
      permission: 'tasks.delete',
      reach: 'team',
    });

    const asWide = await patchAs(cookie, target.id, {
      grants: ['lists.tags', 'tasks.delete'],
      reaches: { 'tasks.delete': 'team' },
    });
    expect(asWide.status, JSON.stringify(asWide.body)).toBe(200);
    expect(asWide.body.reaches).toEqual({ 'tasks.delete': 'team' });
  });

  test('Administrador (P.O.) cannot be edited: 422', async () => {
    const administrator = await builtIn('admin');
    const res = await call('admin', 'PATCH', `/permission-profiles/${administrator.id}`, {
      grants: [],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('profile_locked');
  });

  test('nobody but an administrator changes their own profile: 403 administrator_only', async () => {
    const profile = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Gente'),
      grants: ['people.manage_profiles', 'people.bind_profiles'],
    });
    const person = await createTestUser(db, admin, { role: 'member' });
    await ok('admin', 'PUT', `/permission-profiles/${profile.id}/people`, { userIds: [person.id] });
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/permission-profiles/${profile.id}`,
      headers: { cookie: await loginAs(app, person) },
      payload: { grants: ['people.bind_profiles'] },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.details).toEqual({ reason: 'administrator_only' });
  });

  test('without "Gerenciar perfis": 403', async () => {
    const profile = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Só vincula'),
      grants: ['people.bind_profiles'],
    });
    const person = await createTestUser(db, admin, { role: 'member' });
    await ok('admin', 'PUT', `/permission-profiles/${profile.id}/people`, { userIds: [person.id] });
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/permission-profiles/${profile.id}`,
      headers: { cookie: await loginAs(app, person) },
      payload: { name: 'Outro nome' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.details).toEqual({ permission: 'people.manage_profiles' });
  });
});

describe('deleting', () => {
  test('a profile nobody is bound to is deleted, with its event', async () => {
    const profile = await ok('admin', 'POST', '/permission-profiles', {
      name: unique('Temporário'),
      grants: ['lists.tags'],
    });
    expect((await call('admin', 'DELETE', `/permission-profiles/${profile.id}`)).status).toBe(204);
    expect((await profiles()).some((row) => row.id === profile.id)).toBe(false);
    const [event] = await eventsOf(profile.id, 'permission_profile.deleted');
    expect(event?.payload).toEqual({
      before: { name: profile.name, description: '', grants: ['lists.tags'] },
    });
  });

  test('a profile people are bound to is refused: 409 with how many', async () => {
    const profile = await ok('admin', 'POST', '/permission-profiles', { name: unique('Ocupado') });
    const person = await createTestUser(db, admin, { role: 'member' });
    await ok('admin', 'PUT', `/permission-profiles/${profile.id}/people`, { userIds: [person.id] });
    const res = await call('admin', 'DELETE', `/permission-profiles/${profile.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'profile_in_use', details: { peopleCount: 1 } });
  });

  test('a built-in profile is never deleted: 422', async () => {
    const guest = await builtIn('guest');
    const res = await call('admin', 'DELETE', `/permission-profiles/${guest.id}`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('profile_locked');
  });
});

describe('binding people', () => {
  test('moves each person to the profile, with one event per person who changed', async () => {
    const profile = await ok('admin', 'POST', '/permission-profiles', { name: unique('Suporte') });
    const first = await createTestUser(db, admin, { role: 'member' });
    const second = await createTestUser(db, admin, { role: 'member' });
    const membro = await builtIn('member');
    const bound = await ok('admin', 'PUT', `/permission-profiles/${profile.id}/people`, {
      userIds: [first.id, second.id],
    });
    expect(bound.people.map((person: any) => person.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    const [event] = await eventsOf(first.id, 'user.profile_assigned');
    expect(event?.payload).toEqual({
      before: { profileId: membro.id },
      after: { profileId: profile.id },
    });

    await ok('admin', 'PUT', `/permission-profiles/${profile.id}/people`, { userIds: [first.id] });
    expect(await eventsOf(first.id, 'user.profile_assigned')).toHaveLength(1);
  });

  test('the company’s last Administrador cannot be moved away: 422', async () => {
    const membro = await builtIn('member');
    const res = await call('admin', 'PUT', `/permission-profiles/${membro.id}/people`, {
      userIds: [admin.id],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('last_administrator');
  });

  test('with a second Administrador, the first may move', async () => {
    const administrator = await builtIn('admin');
    const second = await createTestUser(db, admin, { role: 'admin' });
    const temporary = await createTestUser(db, admin, { role: 'admin' });
    expect((await builtIn('admin')).people.map((p: any) => p.id)).toContain(second.id);
    const membro = await builtIn('member');
    await ok('admin', 'PUT', `/permission-profiles/${membro.id}/people`, {
      userIds: [temporary.id],
    });
    expect((await builtIn('admin')).people.map((p: any) => p.id)).not.toContain(temporary.id);
    expect(administrator.id).toBe((await builtIn('admin')).id);
  });

  test('a person of another company → 404', async () => {
    const membro = await builtIn('member');
    const stranger = (await seedCompany(db, { name: unique('Estranha') })).member;
    const res = await call('admin', 'PUT', `/permission-profiles/${membro.id}/people`, {
      userIds: [stranger.id],
    });
    expect(res.status).toBe(404);
  });
});

test('a new person may be created on a chosen profile; otherwise they get their role’s', async () => {
  const profile = await ok('admin', 'POST', '/permission-profiles', { name: unique('Estágio') });
  const chosen = await ok('admin', 'POST', '/users', {
    username: `estagio-${newId().toLowerCase()}`,
    name: 'Estagiária',
    role: 'member',
    profileId: profile.id,
    password: 'senha-inicial-123',
  });
  expect(chosen.profileId).toBe(profile.id);
  const plain = await ok('admin', 'POST', '/users', {
    username: `gestora-${newId().toLowerCase()}`,
    name: 'Gestora',
    role: 'manager',
    password: 'senha-inicial-123',
  });
  expect(plain.profileId).toBe((await builtIn('manager')).id);
  const [event] = await eventsOf(chosen.id, 'user.created');
  expect(event?.payload).toMatchObject({ after: { profileId: profile.id } });
});
