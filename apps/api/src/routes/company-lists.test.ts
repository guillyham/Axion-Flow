// Empresa's lists: Tarefas (`GET /tasks/table`), Clientes (`GET /clients/summaries`, a client's
// header `GET /clients/:id`) and the totals the project and client lists add up. Every number
// counts only the tasks the person can see: Felipe does not see the board "Diretoria", so its
// task never reaches his lists or his totals.
import { clients, tasks, type Db } from '@rr/db';
import { localDate } from '@rr/shared';
import { eq } from 'drizzle-orm';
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
const clientIds = {} as Record<'geral' | 'zeta' | 'inativo', string>;
const projectIds = {} as Record<'build2' | 'produto' | 'customizada', string>;
/** A in progress, B delivered, C a subtask of A in a queue, D not assigned, E without a project, F hidden. */
const numbers = {} as Record<'a' | 'b' | 'c' | 'd' | 'e' | 'f', number>;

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

  clientIds.geral = (await created(adminCookie, '/clients', { name: 'Geral' })).id;
  clientIds.zeta = (await created(adminCookie, '/clients', { name: 'Zéta Exemplo Brasil' })).id;
  clientIds.inativo = (
    await created(adminCookie, '/clients', { name: 'Cliente Antigo', isActive: false })
  ).id;
  // Only imported clients have a code (the importer keeps Runrun.it's).
  await db.update(clients).set({ code: '2253' }).where(eq(clients.id, clientIds.geral));
  const project = (clientId: string, name: string, extra: object = {}) =>
    created(adminCookie, '/projects', { clientId, name, ...extra });
  projectIds.build2 = (
    await project(clientIds.geral, 'Produto Exemplo - build 2', { desiredDueOn: '2026-01-10' })
  ).id;
  projectIds.produto = (await project(clientIds.geral, 'Produto')).id;
  projectIds.customizada = (await project(clientIds.zeta, 'Versão Especial')).id;

  const board = await created(adminCookie, '/boards', {
    name: 'ISP',
    memberIds: [felipe.id, guest.id],
  });
  const stage = (name: string, timeBehaviour: string) =>
    created(adminCookie, `/boards/${board.id}/stages`, { name, timeBehaviour });
  const working = await stage('Trabalhando', 'counting');
  const paused = await stage('Pausada', 'paused');
  const done = await stage('Entregue', 'done');
  const task = async (boardId: string, title: string, extra: object) =>
    (await created(adminCookie, '/tasks', { boardId, title, ...extra })).number as number;
  const move = (number: number, stageId: string) =>
    created(adminCookie, `/tasks/${number}/move`, { stageId });

  numbers.a = await task(board.id, 'Filtro por Situação do Pedido', {
    projectId: projectIds.build2,
    assigneeIds: [felipe.id],
    estimateMinutes: 60,
    isUrgent: true,
  });
  await move(numbers.a, working.id);
  numbers.b = await task(board.id, 'Ajuste na Integração', {
    projectId: projectIds.build2,
    assigneeIds: [admin.id],
    estimateMinutes: 120,
  });
  await move(numbers.b, done.id);
  numbers.c = await task(board.id, 'Revisão do filtro', {
    projectId: projectIds.build2,
    assigneeIds: [felipe.id],
    estimateMinutes: 30,
  });
  await move(numbers.c, paused.id);
  numbers.d = await task(board.id, 'Portal do Assinante', {
    projectId: projectIds.customizada,
    estimateMinutes: 45,
  });
  numbers.e = await task(board.id, 'Sem projeto', {
    projectId: projectIds.produto,
    assigneeIds: [admin.id],
  });
  // Every new task belongs to a project; E stands for older or imported data, which may have none.
  await db.update(tasks).set({ projectId: null }).where(eq(tasks.number, numbers.e));
  const hiddenBoard = await created(adminCookie, '/boards', { name: 'Diretoria' });
  numbers.f = await task(hiddenBoard.id, 'Plano secreto', {
    projectId: projectIds.build2,
    estimateMinutes: 600,
  });

  // C follows from A, as a chain's follow-up does (spec §22).
  const [a] = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.number, numbers.a));
  await db.update(tasks).set({ mainTaskId: a!.id }).where(eq(tasks.number, numbers.c));

  const addTime = (number: number, userId: string, minutes: number) =>
    created(adminCookie, `/tasks/${number}/time-entries`, {
      userId,
      workedOn: today(),
      durationSeconds: minutes * 60,
    });
  await addTime(numbers.a, felipe.id, 90);
  await addTime(numbers.b, admin.id, 60);
  await addTime(numbers.f, admin.id, 120);
});

afterAll(async () => {
  await t.close();
});

function taskNumbers(page: { items: { number: number }[] }): number[] {
  return page.items.map((item) => item.number);
}

describe('GET /tasks/table (Empresa › Tarefas)', () => {
  test('lists every task the person sees, the most active first, then the newest', async () => {
    const page = await read(adminCookie, '/tasks/table');

    expect(page).toMatchObject({ total: 6, page: 1, pageSize: 30 });
    expect(taskNumbers(page)).toEqual([
      numbers.f,
      numbers.a,
      numbers.b,
      numbers.e,
      numbers.d,
      numbers.c,
    ]);
  });

  test('a row has its main task, flag, progress, stage, people, project and client', async () => {
    const page = await read(adminCookie, `/tasks/table?search=${numbers.c}`);
    const subtask = page.items.find((row: any) => row.number === numbers.c);
    const main = (await read(adminCookie, `/tasks/table?search=${numbers.a}`)).items[0];

    expect(subtask).toMatchObject({
      title: 'Revisão do filtro',
      mainTask: { number: numbers.a, title: 'Filtro por Situação do Pedido' },
      isUrgent: false,
      stageName: 'Pausada',
      isDelivered: false,
      assignees: [{ id: felipe.id, name: 'Felipe' }],
      project: { id: projectIds.build2, name: 'Produto Exemplo - build 2' },
      client: { id: clientIds.geral, name: 'Geral' },
    });
    expect(main).toMatchObject({
      mainTask: null,
      isUrgent: true,
      workedSeconds: 90 * 60,
      activitySeconds: 90 * 60,
      estimateMinutes: 60,
    });
    expect(main.activityByDay.at(-1)).toBe(90 * 60);
  });

  test('leaves out the tasks of boards the person does not see', async () => {
    const page = await read(felipeCookie, '/tasks/table');

    expect(page.total).toBe(5);
    expect(taskNumbers(page)).not.toContain(numbers.f);
  });

  test('Abertas and Entregues keep the open or the delivered tasks', async () => {
    const open = await read(adminCookie, '/tasks/table?filter=open');
    const delivered = await read(adminCookie, '/tasks/table?filter=delivered');

    expect(open.total).toBe(5);
    expect(taskNumbers(delivered)).toEqual([numbers.b]);
  });

  test('Subtarefas keeps only the main tasks, or only the follow-ups', async () => {
    const subtasks = await read(adminCookie, '/tasks/table?subtasks=sub');
    const main = await read(adminCookie, '/tasks/table?subtasks=main');

    expect(taskNumbers(subtasks)).toEqual([numbers.c]);
    expect(main.total).toBe(5);
  });

  test('Buscar finds every word of the title, ignoring accents, or the number', async () => {
    const byWords = await read(adminCookie, '/tasks/table?search=filtro situacao');
    const byWord = await read(adminCookie, '/tasks/table?search=filtro&sort=number&direction=asc');
    const byNumber = await read(adminCookie, `/tasks/table?search=%23${numbers.d}`);

    expect(taskNumbers(byWords)).toEqual([numbers.a]);
    expect(taskNumbers(byWord)).toEqual([numbers.a, numbers.c]);
    expect(taskNumbers(byNumber)).toEqual([numbers.d]);
  });

  test('sorts by any column: client, then the newest', async () => {
    const page = await read(adminCookie, '/tasks/table?sort=client&direction=desc');

    // Cliente Exemplo, then Geral's tasks newest first, then the task without a project.
    expect(taskNumbers(page)).toEqual([
      numbers.d,
      numbers.f,
      numbers.c,
      numbers.b,
      numbers.a,
      numbers.e,
    ]);
  });

  test('sorts by Progresso, the furthest over its estimate first', async () => {
    const page = await read(adminCookie, '/tasks/table?sort=progress&direction=desc');

    // A 150%, B 50%, F 20%, then D and C at 0% (the newest first); E has no estimate: last.
    expect(taskNumbers(page)).toEqual([
      numbers.a,
      numbers.b,
      numbers.f,
      numbers.d,
      numbers.c,
      numbers.e,
    ]);
  });

  test('pages of `pageSize`, with the total of every page', async () => {
    const page = await read(
      adminCookie,
      '/tasks/table?sort=number&direction=asc&pageSize=4&page=2',
    );

    expect(page).toMatchObject({ total: 6, page: 2, pageSize: 4 });
    expect(taskNumbers(page)).toEqual([numbers.e, numbers.f]);
  });

  test('a guest sees the tasks of its board, without their projects and clients', async () => {
    const page = await read(guestCookie, '/tasks/table');

    expect(page.total).toBe(5);
    expect(page.items.every((row: any) => row.project === null && row.client === null)).toBe(true);
  });
});

describe('GET /clients/summaries (Todos os clientes)', () => {
  test('lists every client, the most active first, with its projects and code', async () => {
    const page = await read(adminCookie, '/clients/summaries');

    expect(page).toMatchObject({ total: 3, pageSize: 25 });
    expect(page.items[0]).toMatchObject({
      name: 'Geral',
      code: '2253',
      isActive: true,
      projectCount: 2,
      activitySeconds: (90 + 60 + 120) * 60,
    });
    expect(page.items[0].activityByDay).toHaveLength(7);
  });

  test('adds up the tasks of all its projects: states, estimate, hours worked and left', async () => {
    const page = await read(adminCookie, '/clients/summaries?search=Geral');

    // A, B, C and F; F has nobody, C waits paused, A is in progress. Left: C 30 min, F 480 min
    // (A ran over its hour, which leaves nothing).
    expect(page.items[0].totals).toEqual({
      taskCount: 4,
      deliveredTaskCount: 1,
      notAssignedTaskCount: 1,
      queuedTaskCount: 1,
      workingTaskCount: 1,
      estimateMinutes: 60 + 120 + 30 + 600,
      estimatedTaskCount: 4,
      workedSeconds: (90 + 60 + 120) * 60,
      remainingSeconds: (30 + 480) * 60,
    });
  });

  test('a total never counts a task the person cannot see', async () => {
    const page = await read(felipeCookie, '/clients/summaries?search=Geral');

    expect(page.items[0].activitySeconds).toBe((90 + 60) * 60);
    expect(page.items[0].totals).toMatchObject({
      taskCount: 3,
      notAssignedTaskCount: 0,
      estimateMinutes: 60 + 120 + 30,
      workedSeconds: (90 + 60) * 60,
      remainingSeconds: 30 * 60,
    });
  });

  test('Ativos and Inativos, and Buscar by the code', async () => {
    const inactive = await read(adminCookie, '/clients/summaries?filter=inactive');
    const active = await read(adminCookie, '/clients/summaries?filter=active');
    const byCode = await read(adminCookie, '/clients/summaries?search=2253');

    expect(inactive.items.map((row: any) => row.name)).toEqual(['Cliente Antigo']);
    expect(active.total).toBe(2);
    expect(byCode.items.map((row: any) => row.name)).toEqual(['Geral']);
  });

  test('sorts by a total: Horas restantes, the most first', async () => {
    const page = await read(adminCookie, '/clients/summaries?sort=remainingHours&direction=desc');

    expect(page.items.map((row: any) => row.name)).toEqual([
      'Geral',
      'Zéta Exemplo Brasil',
      'Cliente Antigo',
    ]);
    expect(page.items[1].totals).toMatchObject({
      notAssignedTaskCount: 1,
      remainingSeconds: 45 * 60,
    });
    expect(page.items[2].totals.taskCount).toBe(0);
  });

  test('a guest, who sees no clients, gets a 404', async () => {
    const res = await call(guestCookie, 'GET', '/clients/summaries');

    expect(res.status).toBe(404);
  });
});

describe('GET /clients/:id', () => {
  test("answers the client's header", async () => {
    const client = await read(adminCookie, `/clients/${clientIds.geral}`);

    expect(client).toMatchObject({
      id: clientIds.geral,
      name: 'Geral',
      code: '2253',
      isActive: true,
    });
  });

  test('a client the person cannot see, or that does not exist, is a 404', async () => {
    expect((await call(guestCookie, 'GET', `/clients/${clientIds.geral}`)).status).toBe(404);
    expect((await call(adminCookie, 'GET', '/clients/01J0000000000000000000000Z')).status).toBe(
      404,
    );
  });
});

describe('GET /projects/summaries with a client and the totals', () => {
  test("`clientId` keeps the client's projects", async () => {
    const page = await read(adminCookie, `/projects/summaries?clientId=${clientIds.geral}`);

    expect(page.items.map((row: any) => row.name)).toEqual([
      'Produto Exemplo - build 2',
      'Produto',
    ]);
  });

  test('a project has its totals, its desired delivery and how many days it is late', async () => {
    const page = await read(felipeCookie, '/projects/summaries?search=build 2');
    const build2 = page.items[0];
    const late = Math.round((Date.parse(today()) - Date.parse('2026-01-10')) / 86_400_000);

    expect(build2).toMatchObject({ desiredDueOn: '2026-01-10', daysLate: late });
    expect(build2.totals).toMatchObject({
      taskCount: 3,
      deliveredTaskCount: 1,
      workingTaskCount: 1,
    });
  });

  test('sorts by a total: Total de tarefas, the most first', async () => {
    const page = await read(adminCookie, '/projects/summaries?sort=totalTasks&direction=desc');

    expect(page.items.map((row: any) => row.name)).toEqual([
      'Produto Exemplo - build 2',
      'Versão Especial',
      'Produto',
    ]);
  });
});
