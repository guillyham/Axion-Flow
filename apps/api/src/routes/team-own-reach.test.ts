// Who is of "a sua equipe" decides what a switch at that reach allows, so a person holding one may
// not choose it themselves (owner decision, 2026-12-10: "block it, only admins add people"). Anyone
// but an administrator who has any switch at reach `team` may not put a person in a team they are
// in: 403 `team_widens_own_reach`. Every way into a team is tried here, with a session and with a
// personal token. Profiles with no switch at `team` manage teams as they did.
import { REACHES, type PermissionKey, type PermissionReach } from '@rr/shared';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let admin: TestUser;
let adminHeaders: Record<string, string>;
/** The person asking: in `ownTeamId`, with Equipes, Editar pessoas and Excluir tarefas. */
let person: TestUser;
let profileId: string;
let ownTeamId: string;
/** A team the person is not in. */
let otherTeamId: string;

type Reply = { status: number; body: any };
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

async function call(
  headers: Record<string, string>,
  method: Method,
  path: string,
  payload?: object,
): Promise<Reply> {
  const res = await t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers,
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function asAdmin(method: Method, path: string, payload?: object) {
  const res = await call(adminHeaders, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

const GRANTS: PermissionKey[] = [
  'lists.teams',
  'people.invite',
  'people.edit',
  'people.deactivate',
  'tasks.edit',
  'tasks.assign',
  'tasks.delete',
  'time.see_others',
];

/** The person's switches, all at todas but those named in `reaches`. */
async function setReaches(reaches: Partial<Record<PermissionKey, PermissionReach>>) {
  const widest = Object.fromEntries(
    GRANTS.flatMap((key) => (REACHES[key] ? [[key, REACHES[key].at(-1)]] : [])),
  );
  await asAdmin('PATCH', `/permission-profiles/${profileId}`, {
    grants: GRANTS,
    reaches: { ...widest, ...reaches },
  });
}

/** Somebody in no team. */
const newcomer = () => createTestUser(t.db, admin, { role: 'member' });

async function teamIdsOf(userId: string): Promise<string[]> {
  const { items } = await asAdmin('GET', '/teams?limit=100');
  return (items as { id: string; members: { userId: string }[] }[])
    .filter((team) => team.members.some((member) => member.userId === userId))
    .map((team) => team.id);
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ admin } = await seedCompany(t.db));
  adminHeaders = { cookie: await loginAs(t.app, admin) };
  person = await createTestUser(t.db, admin, { role: 'member', name: 'Quem pede' });
  profileId = (await asAdmin('POST', '/permission-profiles', { name: 'Da equipe', grants: GRANTS }))
    .id;
  await asAdmin('PATCH', `/users/${person.id}`, { profileId });
  ownTeamId = (await asAdmin('POST', '/teams', { name: 'A própria' })).id;
  otherTeamId = (await asAdmin('POST', '/teams', { name: 'Outra' })).id;
  await asAdmin('POST', `/teams/${ownTeamId}/members`, { userId: person.id });
});

afterAll(async () => {
  await t.close();
});

describe.each(['session', 'personal token'] as const)('with a %s', (door) => {
  let headers: Record<string, string>;
  const ask = (method: Method, path: string, payload?: object) =>
    call(headers, method, path, payload);

  beforeAll(async () => {
    const cookie = await loginAs(t.app, person);
    if (door === 'session') {
      headers = { cookie };
      return;
    }
    const created = await call({ cookie }, 'POST', '/api-tokens', {
      kind: 'personal',
      name: 'Integração',
      scopes: ['read:all', 'write:all'],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    headers = { authorization: `Bearer ${created.body.token}` };
  });

  /** Every request that puts `userId` in `teamId`. */
  const waysIn: { way: string; request: (userId: string, teamId: string) => Promise<Reply> }[] = [
    {
      way: 'Equipes › adding a member',
      request: (userId, teamId) => ask('POST', `/teams/${teamId}/members`, { userId }),
    },
    {
      way: 'Equipes › adding a leader',
      request: (userId, teamId) =>
        ask('POST', `/teams/${teamId}/members`, { userId, isManager: true }),
    },
    {
      way: 'Usuários › choosing the teams of a person, new or not',
      request: (userId, teamId) => ask('PATCH', `/users/${userId}`, { teamIds: [teamId] }),
    },
  ];

  describe.each(waysIn)('$way', ({ request }) => {
    test('somebody into one’s own team, with a switch at da equipe: 403, and nobody joins', async () => {
      await setReaches({ 'tasks.delete': 'team' });
      const colleague = await newcomer();

      const refused = await request(colleague.id, ownTeamId);

      expect(refused.status, JSON.stringify(refused.body)).toBe(403);
      expect(refused.body.error.code).toBe('team_widens_own_reach');
      expect(await teamIdsOf(colleague.id)).toEqual([]);
    });

    test('somebody into a team one is not in: allowed', async () => {
      await setReaches({ 'tasks.delete': 'team' });
      const colleague = await newcomer();

      const added = await request(colleague.id, otherTeamId);

      expect(added.status, JSON.stringify(added.body)).toBeLessThan(300);
      expect(await teamIdsOf(colleague.id)).toEqual([otherTeamId]);
    });

    test('somebody into one’s own team, with no switch at da equipe: allowed, as before', async () => {
      await setReaches({ 'tasks.delete': 'own' });
      const colleague = await newcomer();

      const added = await request(colleague.id, ownTeamId);

      expect(added.status, JSON.stringify(added.body)).toBeLessThan(300);
      expect(await teamIdsOf(colleague.id)).toEqual([ownTeamId]);
    });

    test('oneself into another team: 403, as for every non-administrator', async () => {
      await setReaches({ 'tasks.delete': 'team' });

      const refused = await request(person.id, otherTeamId);

      expect(refused.status, JSON.stringify(refused.body)).toBe(403);
      expect(refused.body.error.code).toBe('cannot_add_self_to_team');
      expect(await teamIdsOf(person.id)).toEqual([ownTeamId]);
    });
  });

  test('what changes nobody’s team stays allowed: renaming, archiving, restoring, taking off', async () => {
    const colleague = await newcomer();
    await asAdmin('POST', `/teams/${ownTeamId}/members`, { userId: colleague.id });
    await setReaches({ 'tasks.delete': 'team' });

    for (const changes of [{ name: 'A própria' }, { isArchived: true }, { isArchived: false }]) {
      const changed = await ask('PATCH', `/teams/${ownTeamId}`, changes);
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    }
    const keptTeam = await ask('PATCH', `/users/${colleague.id}`, {
      name: 'Novo nome',
      teamIds: [ownTeamId],
    });
    expect(keptTeam.status, JSON.stringify(keptTeam.body)).toBe(200);
    const left = await ask('DELETE', `/teams/${ownTeamId}/members/${colleague.id}`);
    expect(left.status).toBe(204);
  });

  test('a team or a person is never created with people in a team already', async () => {
    await setReaches({ 'tasks.delete': 'team' });

    const team = await ask('POST', '/teams', { name: 'Nova', memberIds: [admin.id] });
    const invited = await ask('POST', '/users', {
      name: 'Convidada',
      username: `convidada-${door.length}`,
      role: 'member',
      password: 'uma-senha-inicial',
      teamIds: [ownTeamId],
    });

    expect([team.status, invited.status]).toEqual([400, 400]);
  });
});

test.each(['people.edit', 'people.deactivate', 'tasks.edit', 'tasks.assign', 'time.see_others'])(
  'any switch at da equipe counts: %s',
  async (key) => {
    await setReaches({ [key]: 'team' });
    const colleague = await newcomer();

    const refused = await call(
      { cookie: await loginAs(t.app, person) },
      'POST',
      `/teams/${ownTeamId}/members`,
      { userId: colleague.id },
    );

    expect(refused.body.error.code).toBe('team_widens_own_reach');
  },
);

test('an administrator puts anybody in any team, their own too', async () => {
  await asAdmin('POST', `/teams/${ownTeamId}/members`, { userId: admin.id });
  const colleague = await newcomer();
  await asAdmin('POST', `/teams/${ownTeamId}/members`, { userId: colleague.id });

  expect(await teamIdsOf(colleague.id)).toEqual([ownTeamId]);
});

test('GET /teams says where the reader would be refused, so the screens do not offer it', async () => {
  const cookie = await loginAs(t.app, person);
  const refusedTeams = async (headers: Record<string, string>) => {
    const { body } = await call(headers, 'GET', '/teams?limit=100');
    return (body.items as { id: string; addingPeopleWidensOwnReach: boolean }[])
      .filter((team) => team.addingPeopleWidensOwnReach)
      .map((team) => team.id);
  };

  await setReaches({ 'tasks.delete': 'team' });
  expect(await refusedTeams({ cookie })).toEqual([ownTeamId]);
  await setReaches({});
  expect(await refusedTeams({ cookie })).toEqual([]);
  expect(await refusedTeams(adminHeaders)).toEqual([]);
});
