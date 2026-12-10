// `deliveredOn`: Eu › Ajustar registros › Ajustar horas lists a person's open tasks, and with
// "Mostrar as feitas no dia atual" on also the ones they delivered on the day being adjusted, so
// hours can go on work finished that day. The day is the company's (America/Sao_Paulo here, UTC−3).
import type { TaskListRowResponse } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import { executeCommand } from '../commands/bus.js';
import { moveTask } from '../commands/tasks.js';
import { actorFor, buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';

let t: TestApp;
let app: FastifyInstance;
let world: TaskWorld;
let adminCookie: string;

beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  world = await createTaskWorld(t.db);
  adminCookie = await loginAs(app, world.admin);
});

afterAll(async () => {
  await t.close();
});

async function listedNumbers(query: Record<string, string>): Promise<number[]> {
  const params = new URLSearchParams({ assignedTo: world.admin.id, order: 'number', ...query });
  const res = await app.inject({
    method: 'GET',
    url: `/api/v1/tasks/rows?${params.toString()}`,
    headers: { cookie: adminCookie },
  });
  expect(res.statusCode).toBe(200);
  return res.json().items.map((row: TaskListRowResponse) => row.number);
}

/** A task assigned to the admin, delivered at `deliveredAt`. */
async function taskDeliveredAt(title: string, deliveredAt: string): Promise<number> {
  const task = await world.newTask({ title, assigneeIds: [world.admin.id] });
  await executeCommand(
    t.db,
    { actor: actorFor(world.admin), now: new Date(deliveredAt) },
    moveTask,
    { number: task.number, stageId: world.doneId },
  );
  return task.number;
}

test('open tasks plus those delivered on the company’s day, and no other delivered task', async () => {
  const open = await world.newTask({ title: 'Ainda aberta', assigneeIds: [world.admin.id] });
  const morning = await taskDeliveredAt('Entregue de manhã', '2026-12-09T13:00:00.000Z');
  // 23h30 of the 9th in São Paulo is already the 10th in UTC: still the 9th for the company.
  const lateEvening = await taskDeliveredAt('Entregue à noite', '2026-12-10T02:30:00.000Z');
  // 23h30 of the 8th in São Paulo, the 9th in UTC: the day before for the company.
  const dayBefore = await taskDeliveredAt('Entregue na véspera', '2026-12-09T02:30:00.000Z');

  const listed = await listedNumbers({ stageKind: 'open', deliveredOn: '2026-12-09' });

  expect(listed).toContain(open.number);
  expect(listed).toContain(morning);
  expect(listed).toContain(lateEvening);
  expect(listed).not.toContain(dayBefore);
});

test('without deliveredOn the open list leaves every delivered task out', async () => {
  const open = await world.newTask({ title: 'Aberta', assigneeIds: [world.admin.id] });
  const delivered = await taskDeliveredAt('Entregue hoje', '2026-12-09T15:00:00.000Z');

  const listed = await listedNumbers({ stageKind: 'open' });

  expect(listed).toContain(open.number);
  expect(listed).not.toContain(delivered);
});

test('deliveredOn alone lists only the tasks delivered that day', async () => {
  const open = await world.newTask({ title: 'Só aberta', assigneeIds: [world.admin.id] });
  const delivered = await taskDeliveredAt('Entregue no dia', '2026-12-09T16:00:00.000Z');

  const listed = await listedNumbers({ deliveredOn: '2026-12-09' });

  expect(listed).toContain(delivered);
  expect(listed).not.toContain(open.number);
});

test('a task delivered that day by someone else on a board the person cannot see stays hidden', async () => {
  const delivered = await taskDeliveredAt('Entregue pelo admin', '2026-12-09T17:00:00.000Z');
  const memberCookie = await loginAs(app, world.member);
  const { boardId } = world;
  // The member sees the board; take them off it, and the task is no longer theirs to see.
  const res = await app.inject({
    method: 'DELETE',
    url: `/api/v1/boards/${boardId}/members/${world.member.id}`,
    headers: { cookie: adminCookie },
  });
  expect(res.statusCode).toBeLessThan(300);

  const params = new URLSearchParams({ deliveredOn: '2026-12-09', order: 'number' });
  const listed = await app.inject({
    method: 'GET',
    url: `/api/v1/tasks/rows?${params.toString()}`,
    headers: { cookie: memberCookie },
  });

  expect(listed.statusCode).toBe(200);
  const numbers = listed.json().items.map((row: TaskListRowResponse) => row.number);
  expect(numbers).not.toContain(delivered);
});

test('deliveredOn takes a calendar day only', async () => {
  const res = await app.inject({
    method: 'GET',
    url: '/api/v1/tasks/rows?deliveredOn=2026-12-09T03:00:00Z',
    headers: { cookie: adminCookie },
  });
  expect(res.statusCode).toBe(400);
});
