// Planned steps on a person's load (owner, 2026-12-03, option A): a step of Tarefas encadeadas
// that someone was picked for, and that has hours, counts on that person in the sprint it will be
// created on, as a "prevista" row (capacity/person-load.ts). Capacidade, the sprint balance,
// Equipes and the suggestions all read that one load, so they agree; once the step's task exists
// the real task replaces the planned row and nothing counts twice.
import { events } from '@rr/db';
import { localDate, type BoardCapacityResponse } from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { applyBoardAutomation } from '../commands/board-automation-apply.js';
import { createBoard } from '../commands/boards.js';
import { executeCommand } from '../commands/bus.js';
import { createTask } from '../commands/tasks.js';
import { userActor } from '../commands/users.js';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld } from '../test/task-fixtures.js';

let app: TestApp;
beforeAll(async () => {
  app = await buildTestApp();
});
afterAll(async () => app.close());

type Participant = BoardCapacityResponse['participants'][number];

/** A sprint with the admin and the member taking part, on the given days. */
async function fixture(days = { startsOn: '2026-11-02', endsOn: '2026-11-15' }) {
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
  await ok('PATCH', `/boards/${world.boardId}`, {
    isSprint: true,
    sprintStartsOn: days.startsOn,
    sprintEndsOn: days.endsOn,
  });
  await ok('PUT', `/boards/${world.boardId}/sprint-participants`, {
    userIds: [world.admin.id, world.member.id],
  });
  const capacity = async (): Promise<BoardCapacityResponse> =>
    ok('GET', `/boards/${world.boardId}/capacity`);
  const memberOn = async (): Promise<Participant> =>
    (await capacity()).participants.find((person) => person.userId === world.member.id)!;
  /** A task the admin has, whose chain has one Revisão of `minutes` still to be created. */
  const mainWithStep = async (minutes: number) => {
    const main = await world.newTask({
      estimateMinutes: 60,
      assigneeIds: [world.admin.id],
      followups: [{ typeId: world.revisaoTypeId, maxDurationMinutes: minutes }],
    });
    const shown = await ok('GET', `/tasks/${main.number}`);
    return { main, followupId: shown.chain.followups[0].id as string };
  };
  return { world, ok, capacity, memberOn, mainWithStep };
}

/** The rows of a person's load, as `[number, isPlanned, allocatedMinutes]`. */
const rowsOf = (person: Participant) =>
  person.tasks.map((task) => [task.number, task.isPlanned, task.allocatedMinutes]);

test('a chain step planned for someone is a prevista row of theirs, until Criar makes its task', async () => {
  const f = await fixture();
  const { main, followupId } = await f.mainWithStep(150);
  await f.ok('PUT', `/followups/${followupId}/planned-assignee`, { userId: f.world.member.id });

  const planned = await f.memberOn();

  expect(planned.tasks).toEqual([
    expect.objectContaining({
      number: main.number,
      title: 'Revisão',
      isPlanned: true,
      isOnThisBoard: true,
      allocatedMinutes: 150,
      allocatedRemainingMinutes: 150,
    }),
  ]);
  expect(planned.allocatedMinutes).toBe(150);
  expect((await f.capacity()).balance).toMatchObject({
    assignedMinutes: 60 + 150,
    plannedMinutes: 0,
  });

  const created = await f.ok('POST', `/followups/${followupId}/create`);

  const handedOver = await f.memberOn();
  expect(rowsOf(handedOver)).toEqual([[created.number, false, 150]]);
  expect(handedOver.allocatedMinutes).toBe(150);
  expect((await f.capacity()).balance).toMatchObject({
    assignedMinutes: 60 + 150,
    plannedMinutes: 0,
  });
});

test('a rule’s step planned for someone is theirs until the rule creates it, then the task is', async () => {
  const f = await fixture();
  const { board: planning, stages } = await f.world.run(createBoard, { name: 'Planejamento' });
  const rule = await f.ok('POST', `/boards/${planning.id}/automations`, {
    name: 'Revisar no sprint',
    isEnabled: true,
    triggerStageId: stages[0]!.id,
    taskTypeId: null,
    targetMode: 'fixed_board',
    targetNameStem: null,
    targetBoardId: f.world.boardId,
    createdTypeId: f.world.revisaoTypeId,
    missingEstimatePolicy: 'create_and_warn',
  });
  const source = await f.world.run(createTask, {
    boardId: planning.id,
    projectId: f.world.projectId,
    title: 'História',
  });
  await f.ok('PUT', `/tasks/${source.number}/planned-estimates/${f.world.revisaoTypeId}`, {
    estimateMinutes: 180,
  });
  await f.ok('PUT', `/tasks/${source.number}/planned-assignees/${f.world.revisaoTypeId}`, {
    userId: f.world.member.id,
  });

  expect(rowsOf(await f.memberOn())).toEqual([[source.number, true, 180]]);

  const [created] = await f.world.db
    .select()
    .from(events)
    .where(and(eq(events.entityId, source.id), eq(events.type, 'task.created')));
  const { result } = await executeCommand(
    f.world.db,
    {
      actor: userActor(f.world.admin),
      now: app.clock.now(),
      causationId: created!.id,
      automationId: rule.id,
    },
    applyBoardAutomation,
    { automationId: rule.id, taskId: source.id, triggerEventId: created!.id },
  );
  const madeNumber = (await f.ok('GET', `/tasks/${source.number}/planning`)).groups[0].createdTask
    .number;

  expect(result!.createdTaskId).not.toBeNull();
  const handedOver = await f.memberOn();
  expect(rowsOf(handedOver)).toEqual([[madeNumber, false, 180]]);
  expect((await f.capacity()).balance).toMatchObject({ assignedMinutes: 180, plannedMinutes: 0 });
});

test('a step planned for nobody stays planned work, on nobody’s load', async () => {
  const f = await fixture();
  await f.mainWithStep(150);

  expect((await f.memberOn()).tasks).toEqual([]);
  expect((await f.capacity()).balance).toMatchObject({ assignedMinutes: 60, plannedMinutes: 150 });
});

test('Equipes and the suggestions use the same free hours as the sprint’s Capacidade', async () => {
  const today = localDate(app.clock.now(), 'America/Sao_Paulo');
  const f = await fixture({ startsOn: today, endsOn: today });
  // One hour a day, every day, so today's sprint holds 60 minutes whatever the weekday.
  await f.ok('PUT', `/users/${f.world.member.id}/work-schedule`, {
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
  const team = await f.ok('POST', '/teams', { name: 'Revisores' });
  await f.ok('POST', `/teams/${team.id}/members`, { userId: f.world.member.id });
  const { followupId } = await f.mainWithStep(40);
  await f.ok('PUT', `/followups/${followupId}/planned-assignee`, { userId: f.world.member.id });
  // Two Backlog tasks nobody has, in a project everyone sees: one fits the 20 minutes left, one
  // only the hour the person would have without the plan.
  const client = await f.ok('POST', '/clients', { name: 'Cliente' });
  const project = await f.ok('POST', '/projects', { name: 'Projeto', clientId: client.id });
  const fits = await f.world.newTask({ title: 'Cabe', estimateMinutes: 15, projectId: project.id });
  await f.world.newTask({ title: 'Não cabe', estimateMinutes: 30, projectId: project.id });

  const member = await f.memberOn();
  const overview = await f.ok('GET', '/teams/overview');
  const equipes = overview.teams
    .find((candidate: { id: string }) => candidate.id === team.id)
    .people.find((candidate: { userId: string }) => candidate.userId === f.world.member.id);

  expect(member).toMatchObject({ capacityMinutes: 60, allocatedMinutes: 40, freeMinutes: 20 });
  expect(equipes.availability).toMatchObject({
    period: 'sprint',
    capacityMinutes: 60,
    allocatedMinutes: 40,
    freeMinutes: 20,
  });
  expect(member.suggestions.map((task) => task.number)).toEqual([fits.number]);
});
