// "Sua equipe" is a limit only while the person it limits cannot move it (review of 2026-12-11). The
// team rule looked at whether the person adding was in the team, so it was enough to have somebody
// else there: a second account of one's own, or a colleague willing to do the adding. Now nobody
// but an administrator brings a person within somebody's switch at "sua equipe" unless they reach
// that person with that switch themself, whichever door they use: joining a team, or a profile.
//
// The cast: `lead` deletes only their team's tasks (Excluir tarefas at "sua equipe") and manages
// teams and people. Their team has one other person, `teammate`; `outsider` is in no team.
import { DEFAULT_GRANTS, newId, type PermissionKey, type PermissionReach } from '@rr/shared';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

type Reply = { status: number; body: any };
type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
type Reaches = Partial<Record<PermissionKey, PermissionReach>>;

let t: TestApp;
let admin: TestUser;
let adminCookie: string;
let lead: TestUser;
let leadCookie: string;
let leadProfileId: string;
let teammate: TestUser;
let outsider: TestUser;

let sequence = 0;
const unique = (prefix: string) => `${prefix} ${++sequence}`;

async function call(
  cookie: string,
  method: Method,
  path: string,
  payload?: object,
): Promise<Reply> {
  const res = await t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() };
}

async function asAdmin(method: Method, path: string, payload?: object) {
  const res = await call(adminCookie, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function createProfile(grants: PermissionKey[], reaches: Reaches = {}): Promise<string> {
  const profile = { name: unique('Perfil'), grants, reaches };
  return (await asAdmin('POST', '/permission-profiles', profile)).id;
}

const newPerson = () => createTestUser(t.db, admin, { role: 'member' });

/** Somebody on a profile with these switches, and the cookie they ask with. */
async function personWith(grants: PermissionKey[], reaches: Reaches = {}) {
  const person = await newPerson();
  const profileId = await createProfile(grants, reaches);
  await asAdmin('PATCH', `/users/${person.id}`, { profileId });
  return { person, cookie: await loginAs(t.app, person) };
}

async function teamOf(...people: TestUser[]): Promise<string> {
  const team = await asAdmin('POST', '/teams', { name: unique('Equipe') });
  for (const person of people) {
    await asAdmin('POST', `/teams/${team.id}/members`, { userId: person.id });
  }
  return team.id;
}

async function memberIdsOf(teamId: string): Promise<string[]> {
  const { items } = await asAdmin('GET', '/teams?limit=100');
  const team = (items as { id: string; members: { userId: string }[] }[]).find(
    (each) => each.id === teamId,
  );
  return team!.members.map((member) => member.userId);
}

/** Every door that puts `userId`, in no team, in `teamId`. */
const doorsIn = [
  {
    door: 'Equipes',
    put: (cookie: string, userId: string, teamId: string) =>
      call(cookie, 'POST', `/teams/${teamId}/members`, { userId }),
  },
  {
    door: 'Usuários',
    put: (cookie: string, userId: string, teamId: string) =>
      call(cookie, 'PATCH', `/users/${userId}`, { teamIds: [teamId] }),
  },
];

function expectWidening(reply: Reply, permission: PermissionKey) {
  expect(reply.status, JSON.stringify(reply.body)).toBe(403);
  expect(reply.body.error.code).toBe('team_widens_others_reach');
  expect(reply.body.error.details).toEqual({ permission });
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ admin } = await seedCompany(t.db));
  adminCookie = await loginAs(t.app, admin);
  lead = await newPerson();
  leadProfileId = await createProfile(
    [
      'lists.teams',
      'people.invite',
      'people.edit',
      'people.bind_profiles',
      'people.manage_profiles',
      'tasks.delete',
    ],
    { 'people.edit': 'all', 'tasks.delete': 'team' },
  );
  await asAdmin('PATCH', `/users/${lead.id}`, { profileId: leadProfileId });
  leadCookie = await loginAs(t.app, lead);
  teammate = await newPerson();
  await teamOf(lead, teammate);
  outsider = await newPerson();
});

afterAll(async () => {
  await t.close();
});

describe('someone at sua equipe with a second account of their own', () => {
  async function secondAccount(profileId?: string): Promise<string> {
    const created = await call(leadCookie, 'POST', '/users', {
      username: `segunda-${newId().toLowerCase()}`,
      name: 'Segunda conta',
      role: 'member',
      password: 'senha-inicial-123',
      ...(profileId === undefined ? {} : { profileId }),
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return created.body.id;
  }

  async function newEmptyTeam(): Promise<string> {
    const created = await call(leadCookie, 'POST', '/teams', { name: unique('Nova') });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return created.body.id;
  }

  describe.each(doorsIn)('by $door', ({ put }) => {
    test('cannot add to its team somebody they do not reach themself', async () => {
      const teamId = await newEmptyTeam();
      const account = await secondAccount(leadProfileId);
      expect((await put(leadCookie, account, teamId)).status).toBeLessThan(300);

      expectWidening(await put(leadCookie, outsider.id, teamId), 'tasks.delete');

      expect(await memberIdsOf(teamId)).toEqual([account]);
    });

    test('cannot add it to a team already full of people they do not reach', async () => {
      const teamId = await newEmptyTeam();
      const somebody = await newPerson();
      expect((await put(leadCookie, somebody.id, teamId)).status).toBeLessThan(300);
      const account = await secondAccount(leadProfileId);

      expectWidening(await put(leadCookie, account, teamId), 'tasks.delete');
    });
  });

  test('may team it with the people they reach: it gets nothing they do not have', async () => {
    const teamId = await newEmptyTeam();
    const account = await secondAccount(leadProfileId);
    const [equipes] = doorsIn;

    expect((await equipes!.put(leadCookie, account, teamId)).status).toBeLessThan(300);
    const added = await equipes!.put(leadCookie, teammate.id, teamId);

    expect(added.status, JSON.stringify(added.body)).toBeLessThan(300);
  });

  // The other order: the account joins everybody without the switch, and gets it afterwards.
  const doorsToTheSwitch: { door: string; give: (account: string) => Promise<Reply> }[] = [
    {
      door: 'Perfis › Vincular pessoas',
      give: (account) =>
        call(leadCookie, 'PUT', `/permission-profiles/${leadProfileId}/people`, {
          userIds: [account],
        }),
    },
    {
      door: 'Usuários › Perfil',
      give: (account) =>
        call(leadCookie, 'PATCH', `/users/${account}`, { profileId: leadProfileId }),
    },
    {
      door: 'Perfis › turning the switch on',
      give: async (account) => {
        const profileId = await createProfile(['tasks.delete'], { 'tasks.delete': 'own' });
        await asAdmin('PATCH', `/users/${account}`, { profileId });
        return call(leadCookie, 'PATCH', `/permission-profiles/${profileId}`, {
          reaches: { 'tasks.delete': 'team' },
        });
      },
    },
  ];

  describe.each(doorsToTheSwitch)('$door', ({ give }) => {
    const inTeamWith = async (person: TestUser): Promise<string> => {
      const { person: account } = await personWith([]);
      await teamOf(account, person);
      return account.id;
    };

    test('cannot give sua equipe to somebody whose team they do not reach', async () => {
      const refused = await give(await inTeamWith(outsider));

      expect(refused.status, JSON.stringify(refused.body)).toBe(403);
      expect(refused.body.error.details).toEqual({
        reason: 'administrator_only',
        permission: 'tasks.delete',
        reach: 'team',
      });
    });

    test('gives it to somebody whose team they reach', async () => {
      const given = await give(await inTeamWith(teammate));

      expect(given.status, JSON.stringify(given.body)).toBeLessThan(300);
    });
  });

  test('a profile that widens nothing is given whatever the person’s team', async () => {
    const account = await newPerson();
    await teamOf(account, outsider);
    await asAdmin('PATCH', `/users/${account.id}`, { profileId: leadProfileId });

    const again = await call(leadCookie, 'PATCH', `/users/${account.id}`, {
      profileId: leadProfileId,
    });

    expect(again.status, JSON.stringify(again.body)).toBe(200);
  });
});

describe('a colleague with Equipes, and no switch at sua equipe', () => {
  describe.each(doorsIn)('by $door', ({ put }) => {
    test('cannot put the person in a large team, when they do not have the switch', async () => {
      const colleague = await personWith(['lists.teams', 'people.edit']);
      const { person } = await personWith(['tasks.delete'], { 'tasks.delete': 'team' });
      const largeTeam = await teamOf(outsider, teammate);

      expectWidening(await put(colleague.cookie, person.id, largeTeam), 'tasks.delete');
    });

    test('cannot put people in the person’s team either', async () => {
      const colleague = await personWith(['lists.teams', 'people.edit']);
      const { person } = await personWith(['tasks.delete'], { 'tasks.delete': 'team' });
      const theirTeam = await teamOf(person);

      expectWidening(
        await put(colleague.cookie, (await newPerson()).id, theirTeam),
        'tasks.delete',
      );
    });

    test('puts people who share another team with the person already: nothing widens', async () => {
      const colleague = await personWith(['lists.teams']);
      const { person } = await personWith(['tasks.delete'], { 'tasks.delete': 'team' });
      const friend = await newPerson();
      await teamOf(person, friend);
      const second = await teamOf(person);

      const [equipes] = doorsIn;
      const added = await equipes!.put(colleague.cookie, friend.id, second);

      expect(added.status, JSON.stringify(added.body)).toBeLessThan(300);
    });

    test('an administrator does all of it', async () => {
      const { person } = await personWith(['tasks.delete'], { 'tasks.delete': 'team' });
      const largeTeam = await teamOf(outsider, teammate);

      const added = await put(adminCookie, person.id, largeTeam);

      expect(added.status, JSON.stringify(added.body)).toBeLessThan(300);
    });
  });
});

// One save in Usuários may change the profile and the teams together. What counts is the teams the
// person ends up with; each save below is two steps anybody could take one after the other.
describe('one save in Usuários that changes a person’s profile and teams', () => {
  const save = (userId: string, changes: { profileId?: string; teamIds: string[] }) =>
    call(leadCookie, 'PATCH', `/users/${userId}`, changes);

  test('gives sua equipe to somebody who leaves the team the actor does not reach', async () => {
    const { person: account } = await personWith([]);
    const left = await teamOf(account, outsider);

    const saved = await save(account.id, { profileId: leadProfileId, teamIds: [] });

    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.profileId).toBe(leadProfileId);
    expect(await memberIdsOf(left)).toEqual([outsider.id]);
  });

  test('does not give it to somebody who joins such a team, and changes nothing', async () => {
    const { person: account } = await personWith([]);
    const joined = await teamOf(outsider);
    const before = await asAdmin('GET', `/users/${account.id}`);

    const refused = await save(account.id, { profileId: leadProfileId, teamIds: [joined] });

    expectWidening(refused, 'tasks.delete');
    expect(await memberIdsOf(joined)).toEqual([outsider.id]);
    expect((await asAdmin('GET', `/users/${account.id}`)).profileId).toBe(before.profileId);
  });

  test('puts in such a team somebody who loses sua equipe', async () => {
    const { person } = await personWith(['tasks.delete'], { 'tasks.delete': 'team' });
    const joined = await teamOf(outsider);

    const saved = await save(person.id, { profileId: await createProfile([]), teamIds: [joined] });

    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(await memberIdsOf(joined)).toEqual(expect.arrayContaining([outsider.id, person.id]));
  });

  // It went by the age of the teams: leaving the older one first made its people new again.
  test('moves somebody at sua equipe to another team of the same people', async () => {
    const { person } = await personWith(['tasks.delete'], { 'tasks.delete': 'team' });
    const older = await teamOf(person, outsider);
    const newer = await teamOf(outsider);

    const saved = await save(person.id, { teamIds: [newer] });

    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(await memberIdsOf(older)).toEqual([outsider.id]);
    expect(await memberIdsOf(newer)).toEqual(expect.arrayContaining([outsider.id, person.id]));
  });
});

describe('a Gestor, on the profile every company starts with', () => {
  let managerCookie: string;
  const [equipes] = doorsIn;

  beforeAll(async () => {
    const manager = await createTestUser(t.db, admin, { role: 'manager' });
    managerCookie = await loginAs(t.app, manager);
  });

  test('manages the teams of people on the default profiles as before', async () => {
    const teamId = await teamOf(await newPerson());

    const added = await equipes!.put(managerCookie, (await newPerson()).id, teamId);

    expect(added.status, JSON.stringify(added.body)).toBe(201);
  });

  test('adds people to the team of someone whose sua equipe is about what Gestor does everywhere', async () => {
    const atTeam: PermissionKey[] = [
      'tasks.edit',
      'tasks.assign',
      'tasks.delete',
      'time.see_others',
    ];
    for (const key of atTeam) {
      expect(DEFAULT_GRANTS.manager).toContainEqual({ key, reach: 'all' });
    }
    const { person } = await personWith(
      atTeam,
      Object.fromEntries(atTeam.map((key) => [key, 'team'])),
    );
    const teamId = await teamOf(person);

    const added = await equipes!.put(managerCookie, (await newPerson()).id, teamId);

    expect(added.status, JSON.stringify(added.body)).toBe(201);
  });

  test('but not of someone who deactivates their team, which a Gestor cannot do', async () => {
    const { person } = await personWith(['people.deactivate'], { 'people.deactivate': 'team' });
    const teamId = await teamOf(person);

    const refused = await equipes!.put(managerCookie, (await newPerson()).id, teamId);

    expectWidening(refused, 'people.deactivate');
  });
});
