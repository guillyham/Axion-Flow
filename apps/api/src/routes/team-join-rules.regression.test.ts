// Regression: putting a person in a team must never widen what the actor can see. A team opens
// boards (`board_teams`) and "Apenas usuários selecionados" projects (`project_viewer_teams`) to
// its people, so a Gestor who could put themself in any team could open any board or hidden
// project without its admins being asked. Rule (owner decision, 2026-12-07): someone who is not an
// administrator may add a person to a team only when they already see every board and project the
// team opens; otherwise 403 `team_opens_hidden_work`. A team they cannot see stays a 404.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
let adminCookie: string;
let clientId: string;

type Reply = { status: number; body: any };

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH',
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

async function ok(cookie: string, method: 'POST' | 'PATCH', path: string, payload: object) {
  const res = await call(cookie, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

let teamNumber = 0;

/** A new team, made by the admin, with nobody in it. */
async function newTeam(): Promise<string> {
  teamNumber += 1;
  return (await ok(adminCookie, 'POST', '/teams', { name: `Diretoria ${teamNumber}` })).id;
}

/** A board only the admin is on, opened to `teamId`. */
async function boardOpenTo(teamId: string): Promise<string> {
  const board = await ok(adminCookie, 'POST', '/boards', { name: `Quadro da equipe ${teamId}` });
  await ok(adminCookie, 'POST', `/boards/${board.id}/teams`, { teamId });
  return board.id;
}

/** A project for chosen people only, chosen for `teamId`. */
async function projectChosenFor(teamId: string): Promise<string> {
  const project = await ok(adminCookie, 'POST', '/projects', {
    clientId,
    name: `Projeto da equipe ${teamId}`,
  });
  await ok(adminCookie, 'PATCH', `/projects/${project.id}`, {
    isVisibleToEveryone: false,
    viewerTeamIds: [teamId],
  });
  return project.id;
}

/** A person bound to a new profile with exactly `grants`, and their session. */
async function personWith(grants: string[], role: TestUser['role'] = 'member') {
  const profile = await ok(adminCookie, 'POST', '/permission-profiles', {
    name: `Perfil ${grants.join(' ')} ${Math.random()}`,
    grants,
  });
  const person = await createTestUser(t.db, admin, { role });
  await ok(adminCookie, 'PATCH', `/users/${person.id}`, { profileId: profile.id });
  return { person, cookie: await loginAs(t.app, person) };
}

async function newManager() {
  const person = await createTestUser(t.db, admin, { role: 'manager' });
  return { person, cookie: await loginAs(t.app, person) };
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ admin } = await seedCompany(t.db));
  adminCookie = await loginAs(t.app, admin);
  clientId = (await ok(adminCookie, 'POST', '/clients', { name: 'Cliente das equipes' })).id;
});

afterAll(async () => {
  await t.close();
});

describe('POST /teams/:id/members', () => {
  it('a Gestor cannot open a board they are not on by adding themselves to its team', async () => {
    const teamId = await newTeam();
    const boardId = await boardOpenTo(teamId);
    const manager = await newManager();

    const added = await call(manager.cookie, 'POST', `/teams/${teamId}/members`, {
      userId: manager.person.id,
    });

    expect(added.status, JSON.stringify(added.body)).toBe(403);
    expect(added.body.error.code).toBe('team_opens_hidden_work');
    expect((await call(manager.cookie, 'GET', `/boards/${boardId}`)).status).toBe(404);
  });

  it('a Gestor cannot add somebody else to a team whose board they do not see', async () => {
    const teamId = await newTeam();
    await boardOpenTo(teamId);
    const manager = await newManager();
    const colleague = await createTestUser(t.db, admin, { role: 'member' });

    const added = await call(manager.cookie, 'POST', `/teams/${teamId}/members`, {
      userId: colleague.id,
    });

    expect(added.status).toBe(403);
    expect(added.body.error.code).toBe('team_opens_hidden_work');
  });

  it('a person who manages teams cannot open a hidden project by joining its team', async () => {
    const teamId = await newTeam();
    const projectId = await projectChosenFor(teamId);
    const teamsManager = await personWith(['lists.teams']);
    expect((await call(teamsManager.cookie, 'GET', `/projects/${projectId}`)).status).toBe(404);

    const added = await call(teamsManager.cookie, 'POST', `/teams/${teamId}/members`, {
      userId: teamsManager.person.id,
    });

    expect(added.status, JSON.stringify(added.body)).toBe(403);
    expect(added.body.error.code).toBe('team_opens_hidden_work');
    expect((await call(teamsManager.cookie, 'GET', `/projects/${projectId}`)).status).toBe(404);
  });

  it('a Gestor may add people to a team whose boards they already see', async () => {
    const teamId = await newTeam();
    const boardId = await boardOpenTo(teamId);
    const manager = await newManager();
    await ok(adminCookie, 'POST', `/boards/${boardId}/members`, { userId: manager.person.id });
    const colleague = await createTestUser(t.db, admin, { role: 'member' });

    const added = await call(manager.cookie, 'POST', `/teams/${teamId}/members`, {
      userId: colleague.id,
    });

    expect(added.status, JSON.stringify(added.body)).toBe(201);
  });

  it('a Gestor may add people to a team that opens nothing', async () => {
    const teamId = await newTeam();
    const manager = await newManager();

    const added = await call(manager.cookie, 'POST', `/teams/${teamId}/members`, {
      userId: manager.person.id,
    });

    expect(added.status, JSON.stringify(added.body)).toBe(201);
  });

  it('an administrator may add anybody to any team', async () => {
    const teamId = await newTeam();
    await boardOpenTo(teamId);
    await projectChosenFor(teamId);
    const colleague = await createTestUser(t.db, admin, { role: 'manager' });

    const added = await call(adminCookie, 'POST', `/teams/${teamId}/members`, {
      userId: colleague.id,
    });

    expect(added.status, JSON.stringify(added.body)).toBe(201);
  });

  it('a team in another company is still a 404, not a 403', async () => {
    const { admin: otherAdmin } = await seedCompany(t.db, { name: 'Outra Empresa' });
    const otherCookie = await loginAs(t.app, otherAdmin);
    const otherTeam = await ok(otherCookie, 'POST', '/teams', { name: 'Equipe de fora' });
    const manager = await newManager();

    const added = await call(manager.cookie, 'POST', `/teams/${otherTeam.id}/members`, {
      userId: manager.person.id,
    });

    expect(added.status).toBe(404);
  });
});

describe('PATCH /users/:id {teamIds}', () => {
  it('a person who edits people cannot open a board by putting themselves in its team', async () => {
    const teamId = await newTeam();
    const boardId = await boardOpenTo(teamId);
    const peopleEditor = await personWith(['people.edit'], 'manager');

    const edited = await call(peopleEditor.cookie, 'PATCH', `/users/${peopleEditor.person.id}`, {
      teamIds: [teamId],
    });

    expect(edited.status, JSON.stringify(edited.body)).toBe(403);
    expect(edited.body.error.code).toBe('team_opens_hidden_work');
    expect((await call(peopleEditor.cookie, 'GET', `/boards/${boardId}`)).status).toBe(404);
  });

  it('a person who edits people cannot open a hidden project through a team', async () => {
    const teamId = await newTeam();
    const projectId = await projectChosenFor(teamId);
    const peopleEditor = await personWith(['people.edit']);

    const edited = await call(peopleEditor.cookie, 'PATCH', `/users/${peopleEditor.person.id}`, {
      teamIds: [teamId],
    });

    expect(edited.status, JSON.stringify(edited.body)).toBe(403);
    expect(edited.body.error.code).toBe('team_opens_hidden_work');
    expect((await call(peopleEditor.cookie, 'GET', `/projects/${projectId}`)).status).toBe(404);
  });

  it('taking a person off a team that opens hidden work is still allowed', async () => {
    const teamId = await newTeam();
    await boardOpenTo(teamId);
    const colleague = await createTestUser(t.db, admin, { role: 'member' });
    await ok(adminCookie, 'PATCH', `/users/${colleague.id}`, { teamIds: [teamId] });
    const peopleEditor = await personWith(['people.edit'], 'manager');

    const edited = await call(peopleEditor.cookie, 'PATCH', `/users/${colleague.id}`, {
      teamIds: [],
    });

    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
  });
});
