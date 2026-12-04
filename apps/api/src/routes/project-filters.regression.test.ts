// Project table filters run before pagination, with the same units and visibility as its cells.
import { projects } from '@rr/db';
import { eq } from 'drizzle-orm';
import { localDate } from '@rr/shared';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';

let t: TestApp;
let cookie: string;
let memberCookie: string;
let mainId: string;
let emptyId: string;
let closedId: string;
let privateId: string;
let clientId: string;

async function create(path: string, payload: object) {
  const response = await t.app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie },
    payload,
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json();
}

async function read(
  fields: object,
  options: { cookie?: string; pageSize?: number; page?: number } = {},
) {
  const query = new URLSearchParams({
    search: 'Filtro completo',
    fields: JSON.stringify(fields),
    pageSize: String(options.pageSize ?? 24),
    page: String(options.page ?? 1),
    sort: 'name',
    direction: 'asc',
  });
  return t.app.inject({
    method: 'GET',
    url: `/api/v1/projects/summaries?${query}`,
    headers: { cookie: options.cookie ?? cookie },
  });
}

beforeAll(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db);
  const member = await createTestUser(t.db, admin, { role: 'member', name: 'Leitor dos filtros' });
  cookie = await loginAs(t.app, admin);
  memberCookie = await loginAs(t.app, member);
  clientId = (await create('/clients', { name: 'Cliente dos filtros A' })).id;
  const otherClientId = (await create('/clients', { name: 'Cliente dos filtros B' })).id;
  mainId = (
    await create('/projects', {
      clientId,
      name: 'Filtro completo principal',
      startsOn: '2026-01-05',
      desiredDueOn: '2026-01-10',
    })
  ).id;
  emptyId = (await create('/projects', { clientId, name: 'Filtro completo vazio' })).id;
  closedId = (
    await create('/projects', { clientId: otherClientId, name: 'Filtro completo entregue' })
  ).id;
  privateId = (
    await create('/projects', { clientId: otherClientId, name: 'Filtro completo privado' })
  ).id;
  const restricted = await t.app.inject({
    method: 'PATCH',
    url: `/api/v1/projects/${privateId}`,
    headers: { cookie },
    payload: { isVisibleToEveryone: false, viewerUserIds: [admin.id] },
  });
  expect(restricted.statusCode, restricted.body).toBe(200);
  await t.db
    .update(projects)
    .set({ createdAt: new Date('2026-01-06T02:30:00Z') })
    .where(eq(projects.id, mainId));
  await t.db
    .update(projects)
    .set({ isClosed: true, closedAt: new Date('2026-01-06T02:30:00Z') })
    .where(eq(projects.id, closedId));
  const board = await create('/boards', { name: 'Quadro dos filtros', memberIds: [member.id] });
  const hiddenBoard = await create('/boards', { name: 'Quadro oculto dos filtros' });
  const working = await create(`/boards/${board.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const done = await create(`/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  for (const [title, estimateMinutes, assigned, stageId, seconds, boardId] of [
    ['Trabalhando', 60, true, working.id, 1800, board.id],
    ['Fila', 120, true, null, 0, board.id],
    ['Entregue', 60, true, done.id, 3600, board.id],
    ['Sem responsável', null, false, null, 0, board.id],
    ['Oculta', 600, false, null, 7200, hiddenBoard.id],
  ] as const) {
    const task = await create('/tasks', {
      boardId,
      projectId: mainId,
      title,
      estimateMinutes,
      assigneeIds: assigned ? [member.id] : [],
    });
    if (stageId) await create(`/tasks/${task.number}/move`, { stageId });
    if (seconds)
      await create(`/tasks/${task.number}/time-entries`, {
        workedOn: localDate(t.clock.now(), 'America/Sao_Paulo'),
        durationSeconds: seconds,
      });
  }
});
afterAll(async () => {
  await t?.close();
});

test('client and visibility filters combine and affect the total before paging', async () => {
  const result = await read(
    { clientIds: [clientId], visibility: 'everyone' },
    { pageSize: 1, page: 2 },
  );
  expect(result.statusCode, result.body).toBe(200);
  expect(result.json()).toMatchObject({ total: 2, page: 2, items: [{ id: emptyId }] });
  expect(
    (await read({ visibility: 'selected' })).json().items.map((item: { id: string }) => item.id),
  ).toEqual([privateId]);
  expect((await read({ visibility: 'selected' }, { cookie: memberCookie })).json().total).toBe(0);
});

test.each([
  ['activity', 3.5],
  ['workedHours', 3.5],
  ['remainingHours', 10.5],
  ['totalHours', 14],
  ['hoursProgress', 25],
  ['notAssignedTasks', 2],
  ['queuedTasks', 1],
  ['workingTasks', 1],
  ['deliveredTasks', 1],
  ['totalTasks', 5],
  ['tasksProgress', 20],
] as const)(
  '%s filters in the units shown in the table, with matching counts',
  async (key, value) => {
    const exact = await read({ numbers: { [key]: { min: value, max: value } } });
    expect(exact.statusCode, exact.body).toBe(200);
    expect(exact.json()).toMatchObject({ total: 1, items: [{ id: mainId }] });
    const excluded = await read({ numbers: { [key]: { min: value + 1 } } });
    expect(excluded.json().total).toBe(0);
  },
);

test('aggregate filters count only tasks visible to the caller', async () => {
  const excluded = await read({ numbers: { totalTasks: { min: 5 } } }, { cookie: memberCookie });
  expect(excluded.json().total).toBe(0);
  const visible = await read(
    {
      numbers: {
        totalTasks: { min: 4, max: 4 },
        workedHours: { min: 1.5, max: 1.5 },
        hoursProgress: { min: 38, max: 38 },
      },
    },
    { cookie: memberCookie },
  );
  expect(visible.json()).toMatchObject({ total: 1, items: [{ id: mainId }] });
});

test('date filters use inclusive days, company time zone, and missing-date choices', async () => {
  for (const [key, expected] of [
    ['createdAt', mainId],
    ['closedAt', closedId],
  ] as const) {
    const match = await read({ dates: { [key]: { from: '2026-01-05', to: '2026-01-05' } } });
    expect(match.statusCode, match.body).toBe(200);
    expect(match.json().items.map((item: { id: string }) => item.id)).toEqual([expected]);
  }
  const dates = await read({
    dates: {
      startsOn: { from: '2026-01-05', to: '2026-01-05' },
      desiredDueOn: { to: '2026-01-10' },
    },
  });
  expect(dates.json()).toMatchObject({ total: 1, items: [{ id: mainId }] });
  const missing = await read({ dates: { startsOn: { empty: true }, closedAt: { empty: true } } });
  expect(
    missing
      .json()
      .items.map((item: { id: string }) => item.id)
      .sort(),
  ).toEqual([emptyId, privateId].sort());
});

test('days late and percentages support missing values as well as zero', async () => {
  const late = await read({ numbers: { daysLate: { min: 1 } } });
  expect(late.json().items.map((item: { id: string }) => item.id)).toEqual([mainId]);
  const noProgress = await read({ numbers: { tasksProgress: { empty: true } } });
  expect(noProgress.json().total).toBe(3);
  const zero = await read({ numbers: { totalTasks: { min: 0, max: 0 } } }, { pageSize: 1 });
  expect(zero.json()).toMatchObject({ total: 3, items: expect.any(Array) });
});

test.each([
  { numbers: { totalTasks: { min: 5, max: 1 } } },
  { dates: { startsOn: { from: '2026-02-30' } } },
  { dates: { startsOn: { from: '2026-02-01', to: '2026-01-01' } } },
  { numbers: { notAColumn: { min: 1 } } },
  { numbers: { activity: { min: -1 } } },
])('rejects invalid field filters: %j', async (fields) => {
  expect((await read(fields)).statusCode).toBe(400);
});
