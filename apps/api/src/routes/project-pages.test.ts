// The project pages (Empresa › Projetos): `GET /projects/summaries` (Todos os projetos), and one
// project's page: `GET /projects/:id` (Estatísticas), `/projects/:id/tasks` (Tarefas) and
// `/projects/:id/attachments` (Anexos). Every number counts only the tasks the person can see;
// a project they cannot see, and every project for a guest, is a 404.
import { events, type Db } from '@rr/db';
import { asc, eq } from 'drizzle-orm';
import { localDate } from '@rr/shared';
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
let felipe: TestUser;
let adminCookie: string;
let felipeCookie: string;
let guestCookie: string;
const projectIds = {} as Record<'build2' | 'build1' | 'produto' | 'customizada', string>;
const numbers = {} as Record<'working' | 'delivered' | 'hidden' | 'otherProject', number>;

type Reply = { status: number; body: any };

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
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

async function read(cookie: string, path: string): Promise<any> {
  const res = await call(cookie, 'GET', path);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** Uploads one small file to a task, as a browser's FormData sends it. */
async function attach(number: number, fileName: string): Promise<void> {
  const body = new FormData();
  body.append('file', new Blob(['select 1;'], { type: 'application/sql' }), fileName);
  const request = new Request('http://localhost/', { method: 'POST', body });
  const res = await app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${number}/attachments`,
    headers: { cookie: adminCookie, 'content-type': request.headers.get('content-type')! },
    payload: Buffer.from(await request.arrayBuffer()),
  });
  expect(res.statusCode, res.body).toBe(201);
}

function today(): string {
  return localDate(t.clock.now(), 'America/Sao_Paulo');
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  felipe = await createTestUser(db, admin, { role: 'member', name: 'Felipe' });
  const guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  adminCookie = await loginAs(app, admin);
  felipeCookie = await loginAs(app, felipe);
  guestCookie = await loginAs(app, guest);

  const geral = await created(adminCookie, '/clients', { name: 'Geral' });
  const zeta = await created(adminCookie, '/clients', { name: 'Zéta Exemplo Brasil S/A' });
  const project = (clientId: string, name: string, extra: object = {}) =>
    created(adminCookie, '/projects', { clientId, name, ...extra });
  projectIds.build2 = (
    await project(geral.id, 'Produto Exemplo - V7.1 - build 2', { startsOn: '2026-10-19' })
  ).id;
  projectIds.build1 = (await project(geral.id, 'Produto Exemplo - V7.1 - build 1')).id;
  projectIds.produto = (await project(geral.id, 'Produto')).id;
  projectIds.customizada = (await project(zeta.id, 'Versão Especial - V2.4')).id;
  await call(adminCookie, 'PATCH', `/projects/${projectIds.build1}`, { isClosed: true });

  const board = await created(adminCookie, '/boards', { name: 'ISP', memberIds: [felipe.id] });
  const working = await created(adminCookie, `/boards/${board.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const done = await created(adminCookie, `/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const tag = await created(adminCookie, '/tags', { name: 'felipe', color: '#22C55E' });
  const task = (boardId: string, title: string, extra: object) =>
    created(adminCookie, '/tasks', { boardId, title, ...extra });

  const workingTask = await task(board.id, 'Filtro por Situação do Pedido no Relatório', {
    projectId: projectIds.build2,
    assigneeIds: [felipe.id],
    estimateMinutes: 60,
  });
  const tagged = await call(adminCookie, 'PUT', `/tasks/${workingTask.number}/tags`, {
    tagIds: [tag.id],
  });
  expect(tagged.status).toBe(200);
  await call(adminCookie, 'POST', `/tasks/${workingTask.number}/move`, { stageId: working.id });
  numbers.working = workingTask.number;

  const delivered = await task(board.id, 'Ajuste na Integração de Agenda', {
    projectId: projectIds.build2,
    assigneeIds: [admin.id],
    estimateMinutes: 120,
  });
  await call(adminCookie, 'POST', `/tasks/${delivered.number}/move`, { stageId: done.id });
  numbers.delivered = delivered.number;

  numbers.otherProject = (
    await task(board.id, 'Portal do Assinante', { projectId: projectIds.customizada })
  ).number;

  // A board Felipe does not see, with a task of the same project.
  const hiddenBoard = await created(adminCookie, '/boards', { name: 'Diretoria' });
  numbers.hidden = (
    await task(hiddenBoard.id, 'Plano secreto', {
      projectId: projectIds.build2,
      estimateMinutes: 600,
    })
  ).number;

  // 78 minutes on the working task today (Felipe's), an hour on the delivered one, and two hours
  // on the hidden one; 30 minutes on the other project's task two weeks ago (not "activity").
  const addTime = (number: number, userId: string, workedOn: string, durationSeconds: number) =>
    created(adminCookie, `/tasks/${number}/time-entries`, { userId, workedOn, durationSeconds });
  await addTime(numbers.working, felipe.id, today(), 78 * 60);
  await addTime(numbers.delivered, admin.id, today(), 60 * 60);
  await addTime(numbers.hidden, admin.id, today(), 2 * 60 * 60);
  const twoWeeksAgo = localDate(new Date(t.clock.now().getTime() - 14 * 86_400_000), 'UTC');
  await addTime(numbers.otherProject, admin.id, twoWeeksAgo, 30 * 60);

  // A second apart, so "newest first" has one answer.
  await attach(numbers.working, 'Tarefa_64079.sql');
  t.clock.advance(1000);
  await attach(numbers.delivered, 'ATUALIZA-SQL.sql');
  t.clock.advance(1000);
  await attach(numbers.hidden, 'segredo.sql');
});

afterAll(async () => {
  await t.close();
});

function names(page: { items: { name: string }[] }): string[] {
  return page.items.map((item) => item.name);
}

describe('GET /projects/summaries (Todos os projetos)', () => {
  test('lists every project, the most active in the last 7 days first', async () => {
    const page = await read(adminCookie, '/projects/summaries');

    expect(page.total).toBe(4);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(24);
    expect(names(page)[0]).toBe('Produto Exemplo - V7.1 - build 2');
    const build2 = page.items[0];
    expect(build2).toMatchObject({
      clientName: 'Geral',
      isClosed: false,
      isVisibleToEveryone: true,
      startsOn: '2026-10-19',
      activitySeconds: (78 + 60 + 120) * 60,
    });
    expect(build2.activityByDay).toHaveLength(7);
    expect(build2.activityByDay.at(-1)).toBe((78 + 60 + 120) * 60);
  });

  test('time older than 7 days is not activity', async () => {
    const page = await read(adminCookie, '/projects/summaries?search=Especial');

    expect(page.items[0].activitySeconds).toBe(0);
  });

  test('counts only the time on tasks the person can see', async () => {
    const page = await read(felipeCookie, '/projects/summaries?search=build 2');

    expect(page.items[0].activitySeconds).toBe((78 + 60) * 60);
  });

  test('keeps the open or the closed projects', async () => {
    const open = await read(adminCookie, '/projects/summaries?filter=open&sort=name&direction=asc');
    const closed = await read(adminCookie, '/projects/summaries?filter=closed');

    expect(names(open)).toEqual([
      'Produto',
      'Produto Exemplo - V7.1 - build 2',
      'Versão Especial - V2.4',
    ]);
    expect(names(closed)).toEqual(['Produto Exemplo - V7.1 - build 1']);
    expect(closed.items[0].closedAt).not.toBeNull();
  });

  test('finds projects by name or by client', async () => {
    const byName = await read(
      adminCookie,
      '/projects/summaries?search=v7.1&sort=name&direction=asc',
    );
    const byClient = await read(adminCookie, '/projects/summaries?search=zeta');

    expect(names(byName)).toEqual([
      'Produto Exemplo - V7.1 - build 1',
      'Produto Exemplo - V7.1 - build 2',
    ]);
    expect(names(byClient)).toEqual(['Versão Especial - V2.4']);
  });

  test('sorts by client, then by name', async () => {
    const page = await read(adminCookie, '/projects/summaries?sort=client&direction=desc');

    expect(names(page)[0]).toBe('Versão Especial - V2.4');
  });

  test('pages through the projects', async () => {
    const second = await read(
      adminCookie,
      '/projects/summaries?sort=name&direction=asc&pageSize=2&page=2',
    );

    expect(second.total).toBe(4);
    expect(names(second)).toEqual(['Produto Exemplo - V7.1 - build 2', 'Versão Especial - V2.4']);
  });

  test('a guest sees no projects at all: 404', async () => {
    expect((await call(guestCookie, 'GET', '/projects/summaries')).status).toBe(404);
  });

  // Owner, 2026-12-10: the list is slow at 61,000 tasks, and the default columns show no total;
  // adding up every task of the page was most of its time (docs/reports/2026-12-10-projects-load.md).
  test('totals=without answers the same page without the totals', async () => {
    for (const cookie of [adminCookie, felipeCookie]) {
      for (const view of ['', 'sort=name&direction=asc&', 'sort=totalTasks&', 'filter=closed&']) {
        const whole = await read(cookie, `/projects/summaries?${view}`);
        const lean = await read(cookie, `/projects/summaries?${view}totals=without`);

        expect(lean.items.every((item: any) => !('totals' in item))).toBe(true);
        const withoutTotals = whole.items.map(({ totals: _totals, ...rest }: any) => rest);
        expect({ ...lean, items: lean.items }).toEqual({ ...whole, items: withoutTotals });
      }
    }
  });

  // Aberto as a switch in the list (owner, 2026-12-10) sends what Configurações sends.
  test("the Aberto switch's request closes and reopens a project, and the list follows", async () => {
    const isClosedInList = async () =>
      (await read(adminCookie, '/projects/summaries?search=Produto&totals=without')).items.find(
        (item: any) => item.id === projectIds.produto,
      ).isClosed;

    const closed = await call(adminCookie, 'PATCH', `/projects/${projectIds.produto}`, {
      isClosed: true,
    });
    expect(closed.status).toBe(200);
    expect(await isClosedInList()).toBe(true);
    const [event] = await db
      .select()
      .from(events)
      .where(eq(events.entityId, projectIds.produto))
      .orderBy(asc(events.seq))
      .then((rows) => rows.filter((row) => row.type === 'project.updated').slice(-1));
    expect(event!.payload).toMatchObject({
      before: { isClosed: false, closedAt: null },
      after: { isClosed: true },
    });

    const reopened = await call(adminCookie, 'PATCH', `/projects/${projectIds.produto}`, {
      isClosed: false,
    });
    expect(reopened.status).toBe(200);
    expect(await isClosedInList()).toBe(false);
  });

  test('someone without the clientes e projetos switch cannot flip Aberto: 403', async () => {
    const refused = await call(felipeCookie, 'PATCH', `/projects/${projectIds.produto}`, {
      isClosed: true,
    });

    expect(refused.status).toBe(403);
    const page = await read(adminCookie, '/projects/summaries?search=Produto&totals=without');
    expect(page.items.find((item: any) => item.id === projectIds.produto).isClosed).toBe(false);
  });

  test('totals=with, or no totals at all, brings every row its totals', async () => {
    const asked = await read(adminCookie, '/projects/summaries?totals=with&sort=name');
    const unsaid = await read(adminCookie, '/projects/summaries?sort=name');

    expect(asked).toEqual(unsaid);
    expect(unsaid.items.find((item: any) => item.id === projectIds.build2).totals).toMatchObject({
      taskCount: 3,
      deliveredTaskCount: 1,
    });
  });
});

describe('GET /projects/:id (Estatísticas)', () => {
  test('counts the tasks, the hours and the people of the project', async () => {
    const project = await read(adminCookie, `/projects/${projectIds.build2}`);

    expect(project).toMatchObject({
      name: 'Produto Exemplo - V7.1 - build 2',
      clientName: 'Geral',
      startsOn: '2026-10-19',
      desiredDueOn: null,
      taskCount: 3,
      deliveredTaskCount: 1,
      estimateMinutes: 60 + 120 + 600,
      workedSeconds: (78 + 60 + 120) * 60,
    });
    expect(project.people.map((person: any) => person.name)).toEqual(['Ana Admin', 'Felipe']);
  });

  test('leaves out the tasks the person cannot see', async () => {
    const project = await read(felipeCookie, `/projects/${projectIds.build2}`);

    expect(project).toMatchObject({
      taskCount: 2,
      deliveredTaskCount: 1,
      estimateMinutes: 180,
      workedSeconds: (78 + 60) * 60,
    });
  });

  test('draws the Burnup up to today', async () => {
    const project = await read(adminCookie, `/projects/${projectIds.build2}`);

    expect(project.burnup.at(-1)).toEqual({ day: today(), total: 3, delivered: 1 });
  });

  test('a project nobody has, or one a guest asks for, is a 404', async () => {
    expect((await call(adminCookie, 'GET', '/projects/01HZZZZZZZZZZZZZZZZZZZZZZZ')).status).toBe(
      404,
    );
    expect((await call(guestCookie, 'GET', `/projects/${projectIds.build2}`)).status).toBe(404);
    expect((await call(guestCookie, 'GET', `/projects/${projectIds.build2}/tasks`)).status).toBe(
      404,
    );
    expect(
      (await call(guestCookie, 'GET', `/projects/${projectIds.build2}/attachments`)).status,
    ).toBe(404);
  });
});

describe('GET /projects/:id/tasks (Tarefas)', () => {
  test('lists the open tasks by default, with time, stage, people and tags', async () => {
    const page = await read(adminCookie, `/projects/${projectIds.build2}/tasks`);

    expect(page.total).toBe(2);
    const working = page.items.find((task: any) => task.number === numbers.working);
    expect(working).toMatchObject({
      title: 'Filtro por Situação do Pedido no Relatório',
      activitySeconds: 78 * 60,
      workedSeconds: 78 * 60,
      estimateMinutes: 60,
      stageName: 'Trabalhando',
      isDelivered: false,
      assignees: [{ id: felipe.id, name: 'Felipe' }],
      tags: [expect.objectContaining({ name: 'felipe', color: '#22C55E' })],
    });
  });

  test('keeps the delivered tasks, or all of them', async () => {
    const delivered = await read(
      adminCookie,
      `/projects/${projectIds.build2}/tasks?filter=delivered`,
    );
    const all = await read(adminCookie, `/projects/${projectIds.build2}/tasks?filter=all`);

    expect(delivered.items.map((task: any) => task.number)).toEqual([numbers.delivered]);
    expect(delivered.items[0]).toMatchObject({ isDelivered: true, stageName: 'Entregue' });
    expect(all.total).toBe(3);
  });

  test('leaves out the tasks the person cannot see', async () => {
    const all = await read(felipeCookie, `/projects/${projectIds.build2}/tasks?filter=all`);

    expect(all.items.map((task: any) => task.number)).not.toContain(numbers.hidden);
    expect(all.total).toBe(2);
  });

  test('finds tasks by title or number, and sorts by progress', async () => {
    const byTitle = await read(
      adminCookie,
      `/projects/${projectIds.build2}/tasks?filter=all&search=integração`,
    );
    const byNumber = await read(
      adminCookie,
      `/projects/${projectIds.build2}/tasks?filter=all&search=${numbers.working}`,
    );
    const byProgress = await read(
      adminCookie,
      `/projects/${projectIds.build2}/tasks?filter=all&sort=progress&direction=desc`,
    );

    expect(byTitle.items.map((task: any) => task.number)).toEqual([numbers.delivered]);
    expect(byNumber.items.map((task: any) => task.number)).toEqual([numbers.working]);
    // 78 of 60 minutes (130%), then 60 of 120 (50%), then 120 of 600 (20%).
    expect(byProgress.items.map((task: any) => task.number)).toEqual([
      numbers.working,
      numbers.delivered,
      numbers.hidden,
    ]);
  });
});

describe('GET /projects/:id/attachments (Anexos)', () => {
  test("lists the files of the project's tasks, newest first", async () => {
    const page = await read(adminCookie, `/projects/${projectIds.build2}/attachments`);

    expect(page.items.map((file: any) => file.fileName)).toEqual([
      'segredo.sql',
      'ATUALIZA-SQL.sql',
      'Tarefa_64079.sql',
    ]);
    expect(page.items[2]).toMatchObject({
      sizeBytes: 9,
      uploadedBy: { id: admin.id, name: 'Ana Admin' },
      task: { number: numbers.working, title: 'Filtro por Situação do Pedido no Relatório' },
    });
  });

  test('leaves out the files of tasks the person cannot see, and finds by name', async () => {
    const felipeSees = await read(felipeCookie, `/projects/${projectIds.build2}/attachments`);
    const found = await read(
      adminCookie,
      `/projects/${projectIds.build2}/attachments?search=atualiza`,
    );

    expect(felipeSees.total).toBe(2);
    expect(found.items.map((file: any) => file.fileName)).toEqual(['ATUALIZA-SQL.sql']);
  });

  // Owner, 2026-12-16: a way to keep only the .sql among the .png, .html and the rest.
  test('keeps the chosen types, and counts every type the person can see', async () => {
    const path = `/projects/${projectIds.build2}/attachments`;
    const sql = await read(adminCookie, `${path}?extensions=SQL`);
    const none = await read(adminCookie, `${path}?extensions=png`);
    const felipeSees = await read(felipeCookie, path);

    expect(sql.total).toBe(3);
    expect(none.items).toEqual([]);
    expect(none.total).toBe(0);
    // The types stay on offer whatever is chosen.
    expect(none.extensions).toEqual([{ extension: 'sql', count: 3 }]);
    expect(felipeSees.extensions).toEqual([{ extension: 'sql', count: 2 }]);
  });
});

describe('PATCH /projects/:id (Descrição)', () => {
  test('keeps the description sanitized', async () => {
    const res = await call(adminCookie, 'PATCH', `/projects/${projectIds.produto}`, {
      description: '<p>Build 2 da versão 7.1<script>alert(1)</script></p>',
    });

    expect(res.status).toBe(200);
    const project = await read(adminCookie, `/projects/${projectIds.produto}`);
    expect(project.description).toBe('<p>Build 2 da versão 7.1</p>');
  });

  test('closing a project dates it, and opening it again clears the date', async () => {
    await call(adminCookie, 'PATCH', `/projects/${projectIds.produto}`, { isClosed: true });
    const closed = await read(adminCookie, `/projects/${projectIds.produto}`);
    await call(adminCookie, 'PATCH', `/projects/${projectIds.produto}`, { isClosed: false });
    const open = await read(adminCookie, `/projects/${projectIds.produto}`);

    expect(closed.closedAt).toBe(t.clock.now().toISOString());
    expect(open.closedAt).toBeNull();
  });

  test('a member without the permission cannot change it', async () => {
    const res = await call(felipeCookie, 'PATCH', `/projects/${projectIds.produto}`, {
      description: 'Outra',
    });

    expect(res.status).toBe(403);
  });
});

// The project page's Configurações tab: closing and reopening, and changing the fields the page
// shows. It writes through PATCH /projects/:id (`projects.update`), guarded by the
// "clientes e projetos" switch.
describe('PATCH /projects/:id (Configurações)', () => {
  async function newProject(name: string): Promise<any> {
    const client = await created(adminCookie, '/clients', { name: `Cliente de ${name}` });
    return created(adminCookie, '/projects', { clientId: client.id, name });
  }

  async function projectEvents(projectId: string) {
    const rows = await db
      .select()
      .from(events)
      .where(eq(events.entityId, projectId))
      .orderBy(asc(events.seq));
    return rows.map((row) => [row.type, row.payload]);
  }

  test('closing records when; reopening clears it; both are events', async () => {
    const project = await newProject('Fechamento');
    const closedAt = t.clock.now().toISOString();

    await call(adminCookie, 'PATCH', `/projects/${project.id}`, { isClosed: true });
    t.clock.advance(60_000);
    await call(adminCookie, 'PATCH', `/projects/${project.id}`, { isClosed: false });

    expect((await projectEvents(project.id)).slice(1)).toEqual([
      [
        'project.updated',
        {
          before: { isClosed: false, closedAt: null },
          after: { isClosed: true, closedAt },
        },
      ],
      [
        'project.updated',
        {
          before: { isClosed: true, closedAt },
          after: { isClosed: false, closedAt: null },
        },
      ],
    ]);
  });

  test('closing keeps its tasks, and leaves the open ones open', async () => {
    const project = await newProject('Com tarefas');
    const board = await created(adminCookie, '/boards', { name: 'Quadro do fechamento' });
    const task = await created(adminCookie, '/tasks', {
      boardId: board.id,
      title: 'Ainda aberta',
      projectId: project.id,
    });

    await call(adminCookie, 'PATCH', `/projects/${project.id}`, { isClosed: true });

    const after = await read(adminCookie, `/tasks/${task.number}`);
    expect(after.projectId).toBe(project.id);
    expect(after.isClosed).toBe(false);
    const tasks = await read(adminCookie, `/projects/${project.id}/tasks`);
    expect(tasks.items.map((item: { number: number }) => item.number)).toEqual([task.number]);
  });

  test('changes the name, the client and both dates', async () => {
    const project = await newProject('Antigo');
    const otherClient = await created(adminCookie, '/clients', { name: 'Novo cliente' });

    const res = await call(adminCookie, 'PATCH', `/projects/${project.id}`, {
      name: 'Novo nome',
      clientId: otherClient.id,
      startsOn: '2026-12-01',
      desiredDueOn: '2027-01-15',
    });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const page = await read(adminCookie, `/projects/${project.id}`);
    expect(page).toMatchObject({
      name: 'Novo nome',
      clientId: otherClient.id,
      clientName: 'Novo cliente',
      startsOn: '2026-12-01',
      desiredDueOn: '2027-01-15',
    });
  });

  test('clears a date', async () => {
    const project = await newProject('Sem data');
    await call(adminCookie, 'PATCH', `/projects/${project.id}`, { startsOn: '2026-12-01' });

    await call(adminCookie, 'PATCH', `/projects/${project.id}`, { startsOn: null });

    expect((await read(adminCookie, `/projects/${project.id}`)).startsOn).toBeNull();
  });

  test('a member without the switch: 403 and nothing changes', async () => {
    const project = await newProject('Protegido');

    const res = await call(felipeCookie, 'PATCH', `/projects/${project.id}`, { isClosed: true });

    expect(res.status).toBe(403);
    expect((await read(adminCookie, `/projects/${project.id}`)).isClosed).toBe(false);
  });

  // Not seeing a project comes before the switch (project visibility, 2026-11-29): a change is a
  // 404 like the page, never a 403 that tells the guest the project exists.
  test('a guest, who sees no project: the page and its change are both a 404', async () => {
    const project = await newProject('Invisível');

    const page = await call(guestCookie, 'GET', `/projects/${project.id}`);
    const change = await call(guestCookie, 'PATCH', `/projects/${project.id}`, { isClosed: true });

    expect(page.status).toBe(404);
    expect(change.status).toBe(404);
  });
});
