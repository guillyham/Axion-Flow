// `GET /boards/:id/charts`: a sprint played through the API day by day (the test clock moves a
// day at a time), the sprint dates set on the board, an imported task dated from Runrun.it's
// dates on its row, and who may read the charts.
import { events, tasks, type Db } from '@rr/db';
import { localDate, newId, type BoardChartsResponse } from '@rr/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

const DAY_MS = 86_400_000;

/** The day `offset` days from the test clock's now, in the test company's time zone. */
function dayFromNow(offset: number): string {
  return localDate(new Date(t.clock.now().getTime() + offset * DAY_MS), 'America/Sao_Paulo');
}

// The replay adds an hour between days: anchoring at noon prevents wall-clock-dependent
// failures when the suite happens to start after 23:00 in the company zone.
function resetAtMidday() {
  t.clock.reset();
  const now = t.clock.now();
  const day = localDate(now, 'America/Sao_Paulo');
  t.clock.advance(Date.parse(`${day}T15:00:00Z`) - now.getTime());
}

let t: TestApp;
let db: Db;
let admin: TestUser;
let adminCookie: string;
let outsiderCookie: string;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;

type Reply = { status: number; body: any };

async function call(
  cookie: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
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

async function made(
  path: string,
  payload: object,
  method: 'POST' | 'PATCH' = 'POST',
): Promise<any> {
  const res = await call(adminCookie, method, path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

async function chartsOf(boardId: string): Promise<BoardChartsResponse> {
  const res = await call(adminCookie, 'GET', `/boards/${boardId}/charts`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** A board with Backlog, Fazendo (counting time) and Entregue (done); its stage ids by name. */
async function sprintBoard(name: string) {
  const board = await made('/boards', { name });
  const backlog = board.stages[0].id as string;
  const doing = (
    await made(`/boards/${board.id}/stages`, { name: 'Fazendo', timeBehaviour: 'counting' })
  ).id as string;
  const done = (
    await made(`/boards/${board.id}/stages`, { name: 'Entregue', timeBehaviour: 'done' })
  ).id as string;
  return { id: board.id as string, backlog, doing, done };
}

beforeAll(async () => {
  t = await buildTestApp();
  db = t.db;
  const seeded = await seedCompany(db);
  admin = seeded.admin;
  projectId = await createTestProject(db, admin);
  const outsider = await createTestUser(db, admin, { role: 'member', name: 'Otto de Fora' });
  adminCookie = await loginAs(t.app, admin);
  outsiderCookie = await loginAs(t.app, outsider);
});

afterAll(async () => {
  await t?.close();
});

describe('GET /boards/:id/charts', () => {
  it('replays a sprint day by day: deliveries, reopenings, estimates, tasks added and taken away', async () => {
    resetAtMidday();
    const board = await sprintBoard('Sprint 12');
    const other = await sprintBoard('Sprint 13');
    await made(
      `/boards/${board.id}`,
      { sprintStartsOn: dayFromNow(0), sprintEndsOn: dayFromNow(3) },
      'PATCH',
    );
    // Day 1: three tasks, two estimated.
    const first = await made('/tasks', {
      boardId: board.id,
      projectId,
      title: 'Primeira',
      estimateMinutes: 120,
    });
    const second = await made('/tasks', {
      boardId: board.id,
      projectId,
      title: 'Segunda',
      estimateMinutes: 60,
    });
    const third = await made('/tasks', { boardId: board.id, projectId, title: 'Terceira' });
    // Day 2: the first starts and is delivered; the second's estimate grows.
    t.clock.advance(DAY_MS);
    await made(`/tasks/${first.number}/move`, { stageId: board.doing });
    t.clock.advance(3_600_000);
    await made(`/tasks/${first.number}/move`, { stageId: board.done });
    await made(`/tasks/${second.number}`, { estimateMinutes: 90 }, 'PATCH');
    // Day 3: the first is reopened, a fourth task arrives, the third goes to another board.
    t.clock.advance(DAY_MS);
    await made(`/tasks/${first.number}/move`, { stageId: board.doing });
    await made('/tasks', { boardId: board.id, projectId, title: 'Quarta', estimateMinutes: 30 });
    await made('/tasks/bulk', {
      numbers: [third.number],
      action: { kind: 'move', boardId: other.id, stageId: other.backlog },
    });
    // Day 4: the first is delivered again; the second is deleted.
    t.clock.advance(DAY_MS);
    await made(`/tasks/${first.number}/move`, { stageId: board.done });
    expect((await call(adminCookie, 'DELETE', `/tasks/${second.number}`)).status).toBeLessThan(300);

    const charts = await chartsOf(board.id);

    expect(charts.period).toMatchObject({
      startSource: 'board',
      endSource: 'board',
      isTrimmed: false,
    });
    expect(charts.days).toHaveLength(4);
    const [day1, day2, day3, day4] = charts.days.map((day) => day.actual!);
    expect(day1!.scope).toEqual({ tasks: 3, minutes: 180 });
    expect(day2!.done).toEqual({ tasks: 1, minutes: 120 });
    expect(day2!.added).toEqual({ tasks: 0, minutes: 30 });
    expect(day3!.done.tasks).toBe(0);
    expect(day3!.added).toEqual({ tasks: 1, minutes: 30 });
    expect(day3!.removed).toEqual({ tasks: 1, minutes: 0 });
    expect(day4!.removed).toEqual({ tasks: 1, minutes: 90 });
    expect(day4!.scope).toEqual({ tasks: 2, minutes: 150 });
    expect(day4!.byStage.map((amount) => amount.tasks)).toEqual([1, 0, 1, 0]);
    expect(charts.stages.map((stage) => stage.name)).toEqual(['Backlog', 'Fazendo', 'Entregue']);
    expect(charts.cycleTimes.map((cycle) => [cycle.number, cycle.hours])).toEqual([
      [first.number, 49],
    ]);
    expect(charts.defaultUnit).toBe('hours');
    expect([charts.taskCount, charts.tasksWithoutEstimate]).toEqual([4, 1]);
  });

  it('dates the sprint from the tasks’ desired start and due dates', async () => {
    resetAtMidday();
    const board = await sprintBoard('Sprint 20');
    const today = t.clock.now();
    const start = new Date(today.getTime() - 2 * DAY_MS).toISOString();
    const due = new Date(today.getTime() + 5 * DAY_MS).toISOString();
    await made('/tasks', {
      boardId: board.id,
      projectId,
      title: 'Com datas',
      desiredStartAt: start,
      desiredDueAt: due,
    });
    await made('/tasks', {
      boardId: board.id,
      projectId,
      title: 'Também',
      desiredStartAt: start,
      desiredDueAt: due,
    });

    const charts = await chartsOf(board.id);

    expect(charts.period).toMatchObject({ startSource: 'task_dates', endSource: 'task_dates' });
    expect(charts.days).toHaveLength(8);
    expect(charts.days.filter((day) => day.actual === null)).toHaveLength(5);
    expect(charts.defaultUnit).toBe('tasks');
  });

  it("dates an imported delivered task from Runrun.it's dates, not from the day it was imported", async () => {
    resetAtMidday();
    const board = await sprintBoard('Sprint 30');
    const now = t.clock.now();
    const createdAt = new Date(now.getTime() - 4 * DAY_MS);
    const startedAt = new Date(now.getTime() - 3 * DAY_MS);
    const closedAt = new Date(now.getTime() - 2 * DAY_MS);
    const taskId = newId();
    // As the import wrote it before the close date was kept: it entered its column at creation.
    await db.insert(tasks).values({
      id: taskId,
      companyId: admin.companyId,
      number: 90_001,
      title: 'Veio do Runrun.it',
      boardId: board.id,
      stageId: board.done,
      position: 'a0',
      isClosed: true,
      estimateMinutes: 60,
      enteredStageAt: createdAt,
      runrunitStartedAt: startedAt,
      runrunitClosedAt: closedAt,
      createdAt,
      updatedAt: now,
    });
    await db.insert(events).values({
      id: newId(),
      companyId: admin.companyId,
      type: 'task.imported',
      entityType: 'task',
      entityId: taskId,
      actorType: 'importer',
      actorId: 'runrunit',
      payload: {
        source: 'runrunit',
        externalId: '90001',
        before: null,
        after: {
          boardId: board.id,
          stageId: board.done,
          estimateMinutes: 60,
          number: 90_001,
          createdAt: createdAt.toISOString(),
        },
      },
      occurredAt: now,
    });

    const charts = await chartsOf(board.id);

    // Work on it started on day 2 (Runrun.it's start date); every task is delivered, so the
    // sprint ends on the day of the last delivery, day 3.
    expect(charts.period).toMatchObject({
      startSource: 'work_started',
      endSource: 'last_delivery',
    });
    expect(charts.days.map((day) => day.actual!.done.tasks)).toEqual([0, 1]);
    expect(charts.days[0]!.actual!.byStage.at(-1)!.tasks).toBe(1);
    expect(charts.cycleTimes.map((cycle) => [cycle.hours, cycle.startedFrom])).toEqual([
      [24, 'time_entry'],
    ]);
    expect(charts.deliveredWithoutStart).toBe(0);
  });

  it('covers the sprint dates set on the board, and only them', async () => {
    resetAtMidday();
    const board = await sprintBoard('Sprint 40');
    await made('/tasks', { boardId: board.id, projectId, title: 'Do sprint' });
    const day = dayFromNow;

    const updated = await made(
      `/boards/${board.id}`,
      { sprintStartsOn: day(-1), sprintEndsOn: day(5) },
      'PATCH',
    );
    const charts = await chartsOf(board.id);

    expect(updated).toMatchObject({ sprintStartsOn: day(-1), sprintEndsOn: day(5) });
    expect(charts.period).toMatchObject({
      startDay: day(-1),
      endDay: day(5),
      startSource: 'board',
      endSource: 'board',
    });
    expect(charts.days).toHaveLength(7);
  });

  it('refuses a sprint that ends before it starts', async () => {
    const board = await sprintBoard('Sprint 41');
    await made(`/boards/${board.id}`, { sprintStartsOn: '2026-11-10' }, 'PATCH');

    const refused = await call(adminCookie, 'PATCH', `/boards/${board.id}`, {
      sprintEndsOn: '2026-11-09',
    });

    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('validation');
  });

  it('ends a locked board with open tasks on the day it was locked', async () => {
    resetAtMidday();
    const board = await sprintBoard('Sprint 42');
    await made('/tasks', { boardId: board.id, projectId, title: 'Ficou aberta' });
    t.clock.advance(DAY_MS);
    await made(`/boards/${board.id}`, { isLocked: true }, 'PATCH');
    t.clock.advance(3 * DAY_MS);

    const charts = await chartsOf(board.id);

    expect(charts.period.endSource).toBe('locked');
    expect(charts.days).toHaveLength(2);
  });

  it('says a board with no tasks has none, with empty series', async () => {
    const board = await sprintBoard('Sprint vazio');

    const charts = await chartsOf(board.id);

    expect(charts.taskCount).toBe(0);
    expect(charts.cycleTimes).toEqual([]);
  });

  it('is 404 for a board the reader cannot see, exactly as for one that does not exist', async () => {
    const board = await sprintBoard('Sprint secreto');

    const hidden = await call(outsiderCookie, 'GET', `/boards/${board.id}/charts`);
    const missing = await call(adminCookie, 'GET', `/boards/${newId()}/charts`);

    expect(hidden.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(hidden.body).toEqual(missing.body);
  });

  it('is 401 without a login', async () => {
    const board = await sprintBoard('Sprint anônimo');

    const res = await t.app.inject({ method: 'GET', url: `/api/v1/boards/${board.id}/charts` });

    expect(res.statusCode).toBe(401);
  });
});
