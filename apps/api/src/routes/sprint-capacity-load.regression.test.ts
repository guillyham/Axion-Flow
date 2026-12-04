// Regression (owner report, 2026-12-03): Felipe showed "80h de capacidade" but 679h30 allocated
// on a sprint of 30/11 to 11/12, because the sprint charged every estimate ever put on its board,
// delivered history included, and Equipes added up parallel sprints' hours. A person's load in a
// sprint is only the work of that period (capacity/person-load.ts states the rule).
import { localDate, type BoardCapacityResponse } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { addBoardMember, createBoard } from '../commands/boards.js';
import { createTask, moveTask } from '../commands/tasks.js';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld } from '../test/task-fixtures.js';

let app: TestApp;
beforeAll(async () => {
  app = await buildTestApp();
});
afterAll(async () => app.close());

async function fixture() {
  const world = await createTaskWorld(app.db);
  const cookie = await loginAs(app.app, world.admin);
  const ok = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: object) => {
    const res = await app.app.inject({
      method,
      url: `/api/v1${path}`,
      headers: { cookie },
      ...(payload ? { payload } : {}),
    });
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.body ? res.json() : null;
  };
  const person = world.member;
  /** A board of the world's company that the person sees, as a sprint of the given days or not. */
  const board = async (name: string, sprint?: { startsOn: string; endsOn: string }) => {
    const created = await world.run(createBoard, { name });
    await world.run(addBoardMember, { boardId: created.board.id, userId: person.id });
    if (sprint)
      await ok('PATCH', `/boards/${created.board.id}`, {
        isSprint: true,
        sprintStartsOn: sprint.startsOn,
        sprintEndsOn: sprint.endsOn,
      });
    return created.board.id as string;
  };
  const task = (boardId: string, estimateMinutes: number | null, title = 'Tarefa') =>
    world.run(createTask, {
      boardId,
      projectId: world.projectId,
      title,
      estimateMinutes,
      assigneeIds: [person.id],
    });
  const worked = (number: number, workedOn: string, minutes: number) =>
    ok('POST', `/tasks/${number}/time-entries`, {
      userId: person.id,
      workedOn,
      durationSeconds: minutes * 60,
    });
  const capacityOf = async (boardId: string) => {
    const capacity: BoardCapacityResponse = await ok('GET', `/boards/${boardId}/capacity`);
    return { pool: capacity, person: capacity.participants.find((p) => p.userId === person.id)! };
  };
  return { world, ok, person, board, task, worked, capacityOf };
}

test('a person on two sprints and boards, with delivered history, carries only this period’s work', async () => {
  const f = await fixture();
  // Sprint A: two weeks, Monday 2 to Friday 13 November: 80 h on the default schedule.
  const sprintA = f.world.boardId;
  await f.ok('PATCH', `/boards/${sprintA}`, {
    isSprint: true,
    sprintStartsOn: '2026-11-02',
    sprintEndsOn: '2026-11-13',
  });
  await f.ok('PUT', `/boards/${sprintA}/sprint-participants`, { userIds: [f.person.id] });

  // History on the same board, delivered before the sprint (as imported Runrun.it tasks are):
  // no time in the period, so it takes nothing.
  for (const title of ['Antiga 1', 'Antiga 2', 'Antiga 3']) {
    const old = await f.task(sprintA, 600, title);
    await f.world.run(moveTask, { number: old.number, stageId: f.world.doneId });
  }
  // Open, 10 h, 2 h already worked in the sprint: 2 h worked + 8 h left.
  const open = await f.task(sprintA, 600, 'Aberta');
  await f.worked(open.number, '2026-11-03', 120);
  // Delivered during the sprint after 4 h of work: the 4 h it took.
  const deliveredNow = await f.task(sprintA, 300, 'Entregue no sprint');
  await f.worked(deliveredNow.number, '2026-11-04', 240);
  await f.world.run(moveTask, { number: deliveredNow.number, stageId: f.world.doneId });
  // Ongoing (no estimate): only the time worked, 1 h.
  const ongoing = await f.task(sprintA, null, 'Contínua');
  await f.worked(ongoing.number, '2026-11-05', 60);

  // Sprint B, on another board, from 9 to 20 November: half its working days fall in sprint A,
  // so half of its 10 h open task counts here.
  const sprintB = await f.board('Sprint B', { startsOn: '2026-11-09', endsOn: '2026-11-20' });
  await f.task(sprintB, 600, 'Do outro sprint');
  // A sprint in October and a board that is not a sprint (imported open work): not this period.
  const october = await f.board('Outubro', { startsOn: '2026-10-05', endsOn: '2026-10-16' });
  await f.task(october, 600, 'De outubro');
  const kanban = await f.board('Kanban importado');
  await f.task(kanban, 6000, 'Importada aberta');

  const { pool, person } = await f.capacityOf(sprintA);
  expect(person.capacityMinutes).toBe(4800);
  expect(person.allocatedMinutes).toBe(600 + 240 + 60 + 300);
  expect(person.freeMinutes).toBe(4800 - 1200);
  expect(person.tasks.map((task) => [task.title, task.allocatedMinutes])).toEqual([
    ['Aberta', 600],
    ['Do outro sprint', 300],
    ['Entregue no sprint', 240],
    ['Contínua', 60],
  ]);
  expect(person.tasks.find((task) => task.title === 'Do outro sprint')).toMatchObject({
    boardName: 'Sprint B',
    isOnThisBoard: false,
  });
  // The pool counts this board's work once: 2 + 8 + 4 + 1 h; Sprint B is its own pool.
  expect(pool.estimatedMinutes).toBe(120 + 480 + 240 + 60);
  expect(pool.tasksWithoutEstimate).toBe(1);

  // The readable report says the same.
  const { rows } = await f.world.db.execute(
    sql`SELECT capacity_hours, allocated_hours, free_hours FROM report_sprint_capacity
        WHERE board_id = ${sprintA} AND user_id = ${f.person.id}`,
  );
  expect(rows).toEqual([{ capacity_hours: 80, allocated_hours: 20, free_hours: 60 }]);
});

test('time worked past the estimate counts in full; an open task already over it leaves nothing', async () => {
  const f = await fixture();
  await f.ok('PATCH', `/boards/${f.world.boardId}`, {
    isSprint: true,
    sprintStartsOn: '2026-11-02',
    sprintEndsOn: '2026-11-13',
  });
  await f.ok('PUT', `/boards/${f.world.boardId}/sprint-participants`, { userIds: [f.person.id] });
  const over = await f.task(f.world.boardId, 60, 'Estourada');
  await f.worked(over.number, '2026-11-02', 90);
  // Time from before the sprint shortens what is left but is not this period's.
  const carried = await f.task(f.world.boardId, 600, 'Vinda do sprint anterior');
  await f.worked(carried.number, '2026-10-30', 200);
  const { person } = await f.capacityOf(f.world.boardId);
  expect(person.allocatedMinutes).toBe(90 + 400);
});

test('each task says what the person worked on it and what is left, apart from the period', async () => {
  const f = await fixture();
  const sprint = f.world.boardId;
  await f.ok('PATCH', `/boards/${sprint}`, {
    isSprint: true,
    sprintStartsOn: '2026-11-02',
    sprintEndsOn: '2026-11-13',
  });
  await f.ok('PUT', `/boards/${sprint}/sprint-participants`, { userIds: [f.person.id] });
  const halfway = await f.task(sprint, 720, 'Metade');
  await f.worked(halfway.number, '2026-11-03', 300);
  const over = await f.task(sprint, 720, 'Estourada');
  await f.worked(over.number, '2026-11-04', 840);
  // 2 h before the sprint and 1 h in it: 3 h worked, only the 1 h is this period's.
  const carried = await f.task(sprint, 600, 'Vinda de antes');
  await f.worked(carried.number, '2026-10-30', 120);
  await f.worked(carried.number, '2026-11-05', 60);
  const ongoing = await f.task(sprint, null, 'Sem estimativa');
  await f.worked(ongoing.number, '2026-11-05', 90);
  const delivered = await f.task(sprint, 300, 'Entregue');
  await f.worked(delivered.number, '2026-11-06', 240);
  await f.world.run(moveTask, { number: delivered.number, stageId: f.world.doneId });

  const { person } = await f.capacityOf(sprint);
  const byTitle = (title: string) => person.tasks.find((task) => task.title === title);

  expect(byTitle('Metade')).toMatchObject({
    estimateMinutes: 720,
    isOpen: true,
    workedMinutes: 300,
    remainingMinutes: 420,
    isOverEstimate: false,
    allocatedMinutes: 720,
    allocatedWorkedMinutes: 300,
    allocatedRemainingMinutes: 420,
  });
  expect(byTitle('Estourada')).toMatchObject({
    workedMinutes: 840,
    remainingMinutes: 0,
    isOverEstimate: true,
    allocatedMinutes: 840,
    allocatedWorkedMinutes: 840,
    allocatedRemainingMinutes: 0,
  });
  expect(byTitle('Vinda de antes')).toMatchObject({
    workedMinutes: 180,
    remainingMinutes: 420,
    allocatedMinutes: 480,
    allocatedWorkedMinutes: 60,
    allocatedRemainingMinutes: 420,
  });
  expect(byTitle('Sem estimativa')).toMatchObject({
    estimateMinutes: null,
    hasEstimate: false,
    workedMinutes: 90,
    remainingMinutes: null,
    isOverEstimate: false,
    allocatedWorkedMinutes: 90,
    allocatedRemainingMinutes: 0,
  });
  expect(byTitle('Entregue')).toMatchObject({
    isOpen: false,
    workedMinutes: 240,
    remainingMinutes: 0,
    isOverEstimate: false,
    allocatedMinutes: 240,
  });
  // The parts always make up the period's hours.
  for (const task of person.tasks)
    expect(task.allocatedWorkedMinutes + task.allocatedRemainingMinutes).toBe(
      task.allocatedMinutes,
    );
});

test('Equipes counts a person on two parallel running sprints once, not twice', async () => {
  const f = await fixture();
  await f.ok('PUT', `/users/${f.person.id}/work-schedule`, {
    days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(
      (weekday) => ({
        weekday,
        workMinutes: 60,
        startsAt: '09:00',
        endsAt: '10:00',
        lunchStartsAt: null,
        lunchEndsAt: null,
      }),
    ),
  });
  const today = localDate(app.clock.now(), 'America/Sao_Paulo');
  const sprintA = f.world.boardId;
  await f.ok('PATCH', `/boards/${sprintA}`, {
    isSprint: true,
    sprintStartsOn: today,
    sprintEndsOn: today,
  });
  const sprintB = await f.board('Sprint paralelo', { startsOn: today, endsOn: today });
  for (const boardId of [sprintA, sprintB])
    await f.ok('PUT', `/boards/${boardId}/sprint-participants`, { userIds: [f.person.id] });
  await f.task(sprintA, 30);
  await f.task(sprintB, 20);
  const team = await f.ok('POST', '/teams', { name: 'Dois sprints' });
  await f.ok('POST', `/teams/${team.id}/members`, { userId: f.person.id });

  // Each sprint shows the person's whole hour against all of their work in it.
  for (const boardId of [sprintA, sprintB]) {
    const { person } = await f.capacityOf(boardId);
    expect([person.capacityMinutes, person.allocatedMinutes]).toEqual([60, 50]);
    const { rows } = await f.world.db.execute(
      sql`SELECT allocated_hours FROM report_sprint_capacity
          WHERE board_id = ${boardId} AND user_id = ${f.person.id}`,
    );
    expect(rows).toEqual([{ allocated_hours: 50 / 60 }]);
  }
  const overview = await f.ok('GET', '/teams/overview');
  const row = overview.teams
    .find((candidate: { id: string }) => candidate.id === team.id)
    .people.find((candidate: { userId: string }) => candidate.userId === f.person.id);
  expect(row.availability).toMatchObject({
    period: 'sprint',
    capacityMinutes: 60,
    allocatedMinutes: 50,
    freeMinutes: 10,
  });
});
