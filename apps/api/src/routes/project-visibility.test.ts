// Project visibility (the project's Configurações › Visibilidade): "Visível para todos" or "Apenas
// usuários selecionados" with the chosen people and teams, set through PATCH /projects/:id by who
// may manage projects ("clientes e projetos"). A restricted project is seen only by those chosen,
// the people in the chosen teams and those who manage projects (packages/db/src/visibility.ts);
// to everyone else it does not exist (404). The tasks in it stay where their boards show them.
import { events, type Db } from '@rr/db';
import { asc, eq } from 'drizzle-orm';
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

type Who = 'admin' | 'manager' | 'member' | 'chosenMember' | 'teamMember' | 'guest';
const people = {} as Record<Who, TestUser>;
const cookies = {} as Record<Who, string>;
let teamId: string;
let clientId: string;
let boardId: string;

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

async function ok(who: Who, method: 'GET' | 'POST' | 'PATCH', path: string, payload?: unknown) {
  const res = await call(who, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

let projectNumber = 0;

/** A new project with a unique, searchable name, visible to everyone. */
async function newProject(): Promise<{ id: string; name: string }> {
  projectNumber += 1;
  return ok('admin', 'POST', '/projects', { clientId, name: `Zeladoria ${projectNumber}` });
}

/** A project only the chosen member and the team see (besides who manages projects). */
async function restrictedProject(): Promise<{ id: string; name: string }> {
  const project = await newProject();
  await ok('admin', 'PATCH', `/projects/${project.id}`, {
    isVisibleToEveryone: false,
    viewerUserIds: [people.chosenMember.id],
    viewerTeamIds: [teamId],
  });
  return project;
}

async function projectEvents(projectId: string) {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, projectId))
    .orderBy(asc(events.seq));
  return rows.map((row) => [row.type, row.payload]);
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const { admin } = await seedCompany(db);
  people.admin = admin;
  people.manager = await createTestUser(db, admin, { role: 'manager', name: 'Gina Gestora' });
  people.member = await createTestUser(db, admin, { role: 'member', name: 'Márcia Membro' });
  people.chosenMember = await createTestUser(db, admin, { role: 'member', name: 'Caio Escolhido' });
  people.teamMember = await createTestUser(db, admin, { role: 'member', name: 'Teresa Time' });
  people.guest = await createTestUser(db, admin, { role: 'guest', name: 'Gil Convidado' });
  for (const who of Object.keys(people) as Who[]) cookies[who] = await loginAs(app, people[who]);

  teamId = (await ok('admin', 'POST', '/teams', { name: 'Zeladores' })).id;
  await ok('admin', 'POST', `/teams/${teamId}/members`, { userId: people.teamMember.id });
  clientId = (await ok('admin', 'POST', '/clients', { name: 'Condomínio' })).id;
  boardId = (
    await ok('admin', 'POST', '/boards', {
      name: 'Manutenção',
      memberIds: [people.member.id, people.chosenMember.id],
    })
  ).id;
});

afterAll(async () => {
  await t?.close();
});

// Who sees a restricted project, and how each way of reaching it answers.
const seers: { who: Who; sees: boolean }[] = [
  { who: 'admin', sees: true },
  // The built-in Gestor profile has "clientes e projetos".
  { who: 'manager', sees: true },
  { who: 'member', sees: false },
  { who: 'chosenMember', sees: true },
  { who: 'teamMember', sees: true },
  { who: 'guest', sees: false },
];

describe('a restricted project, role by role', () => {
  let project: { id: string; name: string };

  beforeAll(async () => {
    project = await restrictedProject();
  });

  test.each(seers)('$who: its page is there: $sees', async ({ who, sees }) => {
    const page = await call(who, 'GET', `/projects/${project.id}`);
    const tasks = await call(who, 'GET', `/projects/${project.id}/tasks`);
    const files = await call(who, 'GET', `/projects/${project.id}/attachments`);

    expect([page.status, tasks.status, files.status]).toEqual(
      sees ? [200, 200, 200] : [404, 404, 404],
    );
  });

  test.each(seers)('$who: listed in Empresa › Projetos and the pickers: $sees', async (c) => {
    const pickers = await call(c.who, 'GET', '/projects?limit=100');
    const summaries = await call(
      c.who,
      'GET',
      `/projects/summaries?search=${encodeURIComponent(project.name)}`,
    );

    if (c.who === 'guest') {
      expect([pickers.status, summaries.status]).toEqual([404, 404]);
      return;
    }
    const pickerIds = pickers.body.items.map((item: { id: string }) => item.id);
    const summaryIds = summaries.body.items.map((item: { id: string }) => item.id);
    expect(pickerIds.includes(project.id)).toBe(c.sees);
    expect(summaryIds.includes(project.id)).toBe(c.sees);
  });

  test.each(seers)('$who: found by Buscar em tudo: $sees', async ({ who, sees }) => {
    const found = await ok(who, 'GET', `/search?q=${encodeURIComponent(project.name)}`);

    const foundIds = found.projects.map((item: { id: string }) => item.id);
    expect(foundIds.includes(project.id)).toBe(sees);
  });

  test.each(seers)('$who: may change it: $who is admin or manager', async ({ who, sees }) => {
    const res = await call(who, 'PATCH', `/projects/${project.id}`, { startsOn: '2026-12-01' });

    const managesProjects = who === 'admin' || who === 'manager';
    // Not seeing it comes first: 404, never 403. Seeing it without the switch: 403.
    const expected = managesProjects ? 200 : sees ? 403 : 404;
    expect(res.status, JSON.stringify(res.body)).toBe(expected);
  });
});

describe('PATCH /projects/:id: Visibilidade', () => {
  test('restricting a project records who was chosen in one event', async () => {
    const project = await newProject();

    await ok('admin', 'PATCH', `/projects/${project.id}`, {
      isVisibleToEveryone: false,
      viewerUserIds: [people.chosenMember.id],
      viewerTeamIds: [teamId],
    });

    expect((await projectEvents(project.id)).slice(1)).toEqual([
      [
        'project.updated',
        {
          before: { isVisibleToEveryone: true, viewerUserIds: [], viewerTeamIds: [] },
          after: {
            isVisibleToEveryone: false,
            viewerUserIds: [people.chosenMember.id],
            viewerTeamIds: [teamId],
          },
        },
      ],
    ]);
    const detail = await ok('admin', 'GET', `/projects/${project.id}`);
    expect(detail).toMatchObject({
      isVisibleToEveryone: false,
      viewerUserIds: [people.chosenMember.id],
      viewerTeamIds: [teamId],
    });
  });

  test('opening it to everyone again keeps the chosen, who count again if restricted later', async () => {
    const project = await restrictedProject();

    await ok('admin', 'PATCH', `/projects/${project.id}`, { isVisibleToEveryone: true });

    expect((await call('member', 'GET', `/projects/${project.id}`)).status).toBe(200);
    const detail = await ok('admin', 'GET', `/projects/${project.id}`);
    expect(detail.viewerUserIds).toEqual([people.chosenMember.id]);
    expect((await projectEvents(project.id)).at(-1)).toEqual([
      'project.updated',
      { before: { isVisibleToEveryone: false }, after: { isVisibleToEveryone: true } },
    ]);
  });

  test('changing only the chosen people writes only that change', async () => {
    const project = await restrictedProject();

    await ok('admin', 'PATCH', `/projects/${project.id}`, {
      viewerUserIds: [people.chosenMember.id, people.member.id],
      viewerTeamIds: [teamId],
    });

    expect((await projectEvents(project.id)).at(-1)).toEqual([
      'project.updated',
      {
        before: { viewerUserIds: [people.chosenMember.id] },
        after: { viewerUserIds: [people.chosenMember.id, people.member.id].sort() },
      },
    ]);
    expect((await call('member', 'GET', `/projects/${project.id}`)).status).toBe(200);
  });

  test('sending the same choice again writes nothing', async () => {
    const project = await restrictedProject();
    const before = await projectEvents(project.id);

    await ok('admin', 'PATCH', `/projects/${project.id}`, {
      isVisibleToEveryone: false,
      viewerUserIds: [people.chosenMember.id, people.chosenMember.id],
      viewerTeamIds: [teamId],
    });

    expect(await projectEvents(project.id)).toEqual(before);
  });

  test('an unknown person or team is a 404; a guest cannot be chosen (400)', async () => {
    const project = await newProject();
    const path = `/projects/${project.id}`;

    const unknownPerson = await call('admin', 'PATCH', path, { viewerUserIds: [clientId] });
    const unknownTeam = await call('admin', 'PATCH', path, { viewerTeamIds: [clientId] });
    const guest = await call('admin', 'PATCH', path, { viewerUserIds: [people.guest.id] });

    expect([unknownPerson.status, unknownTeam.status, guest.status]).toEqual([404, 404, 400]);
    expect(await projectEvents(project.id)).toHaveLength(1);
  });

  test('deleting a chosen team takes it off the project, with an event', async () => {
    const project = await newProject();
    const doomed = (await ok('admin', 'POST', '/teams', { name: 'Temporária' })).id;
    await ok('admin', 'PATCH', `/projects/${project.id}`, {
      isVisibleToEveryone: false,
      viewerTeamIds: [doomed, teamId],
    });

    const deleted = await call('admin', 'DELETE', `/teams/${doomed}`);

    expect(deleted.status, JSON.stringify(deleted.body)).toBeLessThan(300);
    const detail = await ok('admin', 'GET', `/projects/${project.id}`);
    expect(detail.viewerTeamIds).toEqual([teamId]);
    expect((await projectEvents(project.id)).at(-1)).toEqual([
      'project.updated',
      { before: { viewerTeamIds: [doomed, teamId].sort() }, after: { viewerTeamIds: [teamId] } },
    ]);
  });
});

// Decision (visibility.ts): the project is hidden, not the work in it.
describe('the tasks of a project someone cannot see', () => {
  test('stay on the board, and can be edited without touching the project', async () => {
    const project = await restrictedProject();
    const task = await ok('admin', 'POST', '/tasks', {
      boardId,
      title: 'Trocar lâmpadas',
      projectId: project.id,
    });

    const seen = await ok('member', 'GET', `/tasks/${task.number}`);
    expect(seen.projectId).toBe(project.id);
    // The task form sends the project back as it was: that is not a change of project.
    await ok('member', 'PATCH', `/tasks/${task.number}`, {
      title: 'Trocar todas as lâmpadas',
      projectId: project.id,
    });
    expect((await ok('member', 'GET', `/tasks/${task.number}`)).title).toBe(
      'Trocar todas as lâmpadas',
    );
  });

  test('cannot be put into it by someone who does not see it', async () => {
    const project = await restrictedProject();
    const open = await newProject();
    const task = await ok('member', 'POST', '/tasks', {
      boardId,
      title: 'Pintar portão',
      projectId: open.id,
    });

    const moved = await call('member', 'PATCH', `/tasks/${task.number}`, {
      projectId: project.id,
    });
    const createdInIt = await call('member', 'POST', '/tasks', {
      boardId,
      title: 'Limpar caixa',
      projectId: project.id,
    });

    expect([moved.status, createdInIt.status]).toEqual([404, 404]);
  });
});
