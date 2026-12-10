// `GET /teams/overview`, the top bar's Equipes (spec §18): per team, per person, what they are
// working on now and their tasks: open and assigned to them, and delivered in the last 7 days.
// Every task counted is one the viewer can see; the people listed are those the viewer can see.
import { type Db } from '@rr/db';
import { OVERVIEW_LIST_LIMIT } from '@rr/shared';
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
let felipe: TestUser;
let rafael: TestUser;
let adminCookie: string;
let felipeCookie: string;
let teamId: string;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;
const numbers = {} as Record<'working' | 'urgentLate' | 'delivered' | 'own' | 'hidden', number>;

type Reply = { status: number; body: any };

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH',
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

async function created(cookie: string, path: string, payload: unknown): Promise<any> {
  const res = await call(cookie, 'POST', path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  projectId = await createTestProject(db, admin);
  felipe = await createTestUser(db, admin, { role: 'member', name: 'Felipe' });
  rafael = await createTestUser(db, admin, { role: 'member', name: 'Rafael Exemplo' });
  adminCookie = await loginAs(app, admin);
  felipeCookie = await loginAs(app, felipe);

  const team = await created(adminCookie, '/teams', { name: 'Desenvolvimento Mobile' });
  teamId = team.id;
  await created(adminCookie, `/teams/${teamId}/members`, { userId: felipe.id, isManager: true });
  await created(adminCookie, `/teams/${teamId}/members`, { userId: rafael.id });

  const board = await created(adminCookie, '/boards', { name: 'Mobile', teamIds: [teamId] });
  const working = await created(adminCookie, `/boards/${board.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const done = await created(adminCookie, `/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const client = await created(adminCookie, '/clients', { name: 'Cliente Beta' });
  const project = await created(adminCookie, '/projects', {
    clientId: client.id,
    name: 'Operação Cliente Beta',
  });

  // Felipe asks Rafael for two tasks; Rafael is working on one of them.
  const task = (title: string, extra: Record<string, unknown>) =>
    created(felipeCookie, '/tasks', { boardId: board.id, projectId, title, ...extra });
  const workingTask = await task('Operação', { assigneeIds: [rafael.id], projectId: project.id });
  await call(felipeCookie, 'POST', `/tasks/${workingTask.number}/move`, { stageId: working.id });
  numbers.working = workingTask.number;
  const late = await task('Corrigir login', {
    assigneeIds: [rafael.id],
    isUrgent: true,
    desiredDueAt: '2020-01-01T12:00:00.000Z',
  });
  numbers.urgentLate = late.number;
  const delivered = await task('Tela de equipamentos', { assigneeIds: [rafael.id] });
  await call(felipeCookie, 'POST', `/tasks/${delivered.number}/move`, { stageId: done.id });
  numbers.delivered = delivered.number;
  // Felipe's own task, for himself: not one he "opened to others".
  numbers.own = (await task('Revisar testes', { assigneeIds: [felipe.id] })).number;

  // A board Felipe does not see, with a task for Rafael.
  const hiddenBoard = await created(adminCookie, '/boards', {
    name: 'Diretoria',
    memberIds: [rafael.id],
  });
  const hidden = await created(adminCookie, '/tasks', {
    boardId: hiddenBoard.id,
    projectId,
    title: 'Plano secreto',
    assigneeIds: [rafael.id],
  });
  numbers.hidden = hidden.number;
});

afterAll(async () => {
  await t.close();
});

async function personIn(cookie: string, userId: string): Promise<any> {
  const res = await call(cookie, 'GET', '/teams/overview');
  expect(res.status).toBe(200);
  const team = res.body.teams.find((candidate: any) => candidate.id === teamId);
  return team.people.find((person: any) => person.userId === userId);
}

const numbersOf = (tasks: { number: number }[]) => tasks.map((task) => task.number).sort();

test('a team lists its people by name, its leader marked', async () => {
  const res = await call(felipeCookie, 'GET', '/teams/overview');

  const team = res.body.teams.find((candidate: any) => candidate.id === teamId);
  expect(team.name).toBe('Desenvolvimento Mobile');
  expect(team.people.map((person: any) => [person.name, person.isManager])).toEqual([
    ['Felipe', true],
    ['Rafael Exemplo', false],
  ]);
});

test('working on: the open task assigned to the person in a counting stage, with client and project', async () => {
  const person = await personIn(felipeCookie, rafael.id);

  expect(person.workingOn).toMatchObject({
    number: numbers.working,
    title: 'Operação',
    clientName: 'Cliente Beta',
    projectName: 'Operação Cliente Beta',
  });
  expect(typeof person.workingOn.since).toBe('string');
});

test('nobody working on anything shows null', async () => {
  const person = await personIn(felipeCookie, felipe.id);

  expect(person.workingOn).toBeNull();
});

test('Abertas lists the open tasks assigned to the person, with urgency and due date', async () => {
  const person = await personIn(felipeCookie, rafael.id);

  expect(numbersOf(person.assigned)).toEqual([numbers.working, numbers.urgentLate].sort());
  const late = person.assigned.find((task: any) => task.number === numbers.urgentLate);
  expect(late).toMatchObject({ isUrgent: true, desiredDueAt: '2020-01-01T12:00:00.000Z' });
});

// Owner decision 2026-12-04: Equipes no longer shows what a person opened for others, so the
// overview does not spend a query on it.
test('the tasks a person opened for others are not sent', async () => {
  const person = await personIn(felipeCookie, felipe.id);

  expect(person).not.toHaveProperty('requested');
  expect(person).not.toHaveProperty('requestedCount');
});

test('delivered lists what the person delivered in the last 7 days', async () => {
  const person = await personIn(felipeCookie, rafael.id);

  expect(numbersOf(person.delivered)).toEqual([numbers.delivered]);
});

test('tasks the viewer cannot see are not counted; an admin sees them', async () => {
  const asFelipe = await personIn(felipeCookie, rafael.id);
  const asAdmin = await personIn(adminCookie, rafael.id);

  expect(numbersOf(asFelipe.assigned)).not.toContain(numbers.hidden);
  expect(numbersOf(asAdmin.assigned)).toContain(numbers.hidden);
});

test('each list comes with how many tasks it has, and how many open ones are late or urgent', async () => {
  const rafaelRow = await personIn(felipeCookie, rafael.id);
  const felipeRow = await personIn(felipeCookie, felipe.id);

  expect(rafaelRow).toMatchObject({
    assignedCount: 2,
    lateCount: 1,
    urgentCount: 1,
    deliveredCount: 1,
  });
  expect(felipeRow).toMatchObject({ assignedCount: 1, deliveredCount: 0 });
});

test('a list stops at the first 50 tasks by number; its count still says how many in all', async () => {
  // Bia, in a team of her own, with more open tasks than a list shows.
  const bia = await createTestUser(db, admin, { role: 'member', name: 'Bia' });
  const biaTeam = await created(adminCookie, '/teams', { name: 'Suporte' });
  await created(adminCookie, `/teams/${biaTeam.id}/members`, { userId: bia.id });
  const board = await created(adminCookie, '/boards', { name: 'Suporte', teamIds: [biaTeam.id] });
  const assignedNumbers: number[] = [];
  for (let index = 0; index < OVERVIEW_LIST_LIMIT + 2; index++) {
    const task = await created(adminCookie, '/tasks', {
      boardId: board.id,
      projectId,
      title: `Chamado ${index}`,
      assigneeIds: [bia.id],
      isUrgent: index < 3,
    });
    assignedNumbers.push(task.number);
  }

  const res = await call(adminCookie, 'GET', '/teams/overview');
  const team = res.body.teams.find((candidate: any) => candidate.id === biaTeam.id);
  const person = team.people[0];

  expect(person.assignedCount).toBe(OVERVIEW_LIST_LIMIT + 2);
  expect(person.urgentCount).toBe(3);
  expect(person.assigned.map((task: any) => task.number)).toEqual(
    assignedNumbers.slice(0, OVERVIEW_LIST_LIMIT),
  );
  // The list asked for on its own, as Equipes does when the count opens, stops at the same place.
  const list = await call(adminCookie, 'GET', `/teams/overview/people/${bia.id}/assigned`);
  expect(list.status).toBe(200);
  expect(list.body).toEqual({ tasks: person.assigned, count: OVERVIEW_LIST_LIMIT + 2 });
});

test('archived teams are left out', async () => {
  const archived = await created(adminCookie, '/teams', { name: 'Antiga' });
  await call(adminCookie, 'PATCH', `/teams/${archived.id}`, { isArchived: true });

  const res = await call(adminCookie, 'GET', '/teams/overview');

  expect(res.body.teams.map((team: any) => team.id)).not.toContain(archived.id);
});

test('without a login it is a 401', async () => {
  for (const part of [
    '',
    '/people',
    '/capacity',
    '/tasks',
    `/people/${rafael.id}/assigned`,
    `/people/${rafael.id}/delivered`,
  ]) {
    const res = await app.inject({ method: 'GET', url: `/api/v1/teams/overview${part}` });

    expect(res.statusCode, part).toBe(401);
  }
});

// Bug, 2026-12-09: Equipes showed only "Carregando…" until every list and capacity had been
// counted. The screen now asks for its people first, which is quick, and for their capacity and
// their tasks apart, so each fills in when it arrives.
test('the people come on their own, by team, without their tasks or capacity', async () => {
  const res = await call(felipeCookie, 'GET', '/teams/overview/people');

  expect(res.status).toBe(200);
  const team = res.body.teams.find((candidate: any) => candidate.id === teamId);
  expect(team).toEqual({
    id: teamId,
    name: 'Desenvolvimento Mobile',
    people: [
      { userId: felipe.id, name: 'Felipe', isManager: true },
      { userId: rafael.id, name: 'Rafael Exemplo', isManager: false },
    ],
  });
});

test('the capacity and the tasks come apart, by person, as the whole overview has them', async () => {
  for (const cookie of [felipeCookie, adminCookie]) {
    const whole = await call(cookie, 'GET', '/teams/overview');
    const capacity = await call(cookie, 'GET', '/teams/overview/capacity');
    const tasks = await call(cookie, 'GET', '/teams/overview/tasks');
    expect([capacity.status, tasks.status]).toEqual([200, 200]);

    const everyone = whole.body.teams.flatMap((team: any) => team.people);
    for (const { name: _name, isManager: _isManager, availability, ...work } of everyone) {
      expect(capacity.body.people).toContainEqual({ userId: work.userId, availability });
      // The tasks part has the counts; each count's list comes when it is opened (below).
      const { assigned: _assigned, delivered: _delivered, ...counts } = work;
      expect(tasks.body.people).toContainEqual(counts);
    }
    const listed = new Set(everyone.map((person: any) => person.userId));
    expect(capacity.body.people).toHaveLength(listed.size);
    expect(tasks.body.people).toHaveLength(listed.size);
  }
});

// Owner, 2026-12-09: a list brings only what it shows, when it shows it. Equipes shows counts; a
// count's tasks are sent when the count is opened (or the pointer rests on it), not with the counts:
// for an administrator of 61,000 tasks the counts came with 6,400 tasks nobody had asked to see.
test('the tasks part sends the counts without the tasks under them', async () => {
  const tasks = await call(adminCookie, 'GET', '/teams/overview/tasks');

  expect(tasks.status).toBe(200);
  const person = tasks.body.people.find((candidate: any) => candidate.userId === rafael.id);
  expect(person).toMatchObject({ assignedCount: 3, lateCount: 1, urgentCount: 1 });
  expect(person).not.toHaveProperty('assigned');
  expect(person).not.toHaveProperty('delivered');
});

test("a count's list, asked for on its own, is the list the whole overview has", async () => {
  for (const cookie of [felipeCookie, adminCookie]) {
    const whole = await call(cookie, 'GET', '/teams/overview');
    const everyone = whole.body.teams.flatMap((team: any) => team.people);
    expect(everyone.length).toBeGreaterThan(0);
    for (const person of everyone) {
      const assigned = await call(
        cookie,
        'GET',
        `/teams/overview/people/${person.userId}/assigned`,
      );
      const delivered = await call(
        cookie,
        'GET',
        `/teams/overview/people/${person.userId}/delivered`,
      );

      expect(assigned.status).toBe(200);
      expect(assigned.body).toEqual({ tasks: person.assigned, count: person.assignedCount });
      expect(delivered.status).toBe(200);
      expect(delivered.body).toEqual({ tasks: person.delivered, count: person.deliveredCount });
    }
  }
});

test("a count's list holds only tasks the viewer can see", async () => {
  const asFelipe = await call(felipeCookie, 'GET', `/teams/overview/people/${rafael.id}/assigned`);
  const asAdmin = await call(adminCookie, 'GET', `/teams/overview/people/${rafael.id}/assigned`);

  expect(numbersOf(asFelipe.body.tasks)).not.toContain(numbers.hidden);
  expect(numbersOf(asAdmin.body.tasks)).toContain(numbers.hidden);
  const delivered = await call(
    felipeCookie,
    'GET',
    `/teams/overview/people/${rafael.id}/delivered`,
  );
  expect(numbersOf(delivered.body.tasks)).toEqual([numbers.delivered]);
});

test('a list of someone the overview does not show is a 404', async () => {
  // The admin is on no team: Equipes lists them nowhere, so it has no list of theirs to open.
  const offTeams = await call(adminCookie, 'GET', `/teams/overview/people/${admin.id}/assigned`);
  const unknown = await call(adminCookie, 'GET', '/teams/overview/people/NOBODY/delivered');
  const otherList = await call(adminCookie, 'GET', `/teams/overview/people/${rafael.id}/requested`);

  expect(offTeams.status).toBe(404);
  expect(unknown.status).toBe(404);
  expect(otherList.status).toBe(404);
});
