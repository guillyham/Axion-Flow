// The sprint's balance (owner, 2026-12-03): the sprint's hours minus the work its people have,
// minus the work nobody has yet (unassigned tasks and planned follow-ups), is what is left. People
// whose teams only do other task types (testers) are counted apart, with their work, and so is
// all test work: it is summed apart and never taken from what is left.
import type { BoardCapacityResponse } from '@rr/shared';
import { addBoardMember, createBoard } from '../commands/boards.js';
import { createTask } from '../commands/tasks.js';
import { buildTestApp, createTestUser, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld } from '../test/task-fixtures.js';

let app: TestApp;
beforeAll(async () => {
  app = await buildTestApp();
});
afterAll(async () => app.close());

/** A ten-working-day sprint with the admin and the member taking part: 2 × 80 h. */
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
  await ok('PATCH', `/boards/${world.boardId}`, {
    isSprint: true,
    sprintStartsOn: '2026-11-02',
    sprintEndsOn: '2026-11-15',
  });
  const participants = [world.admin.id, world.member.id];
  await ok('PUT', `/boards/${world.boardId}/sprint-participants`, { userIds: participants });
  const balance = async () => {
    const capacity: BoardCapacityResponse = await ok('GET', `/boards/${world.boardId}/capacity`);
    return capacity.balance!;
  };
  /** A team doing only `taskTypeIds`, with `userIds` in it. */
  const team = async (name: string, userIds: string[], taskTypeIds: string[]) => {
    const created = await ok('POST', '/teams', { name });
    for (const userId of userIds) await ok('POST', `/teams/${created.id}/members`, { userId });
    await ok('PUT', `/teams/${created.id}/task-types`, { taskTypeIds });
  };
  return { world, ok, participants, balance, team };
}

test('assigned work comes out of its people, unassigned and planned work out of the pool', async () => {
  const f = await fixture();
  await f.world.newTask({ estimateMinutes: 600, assigneeIds: [f.world.member.id] });
  await f.world.newTask({ estimateMinutes: 120, typeId: f.world.revisaoTypeId });
  await f.world.newTask({
    estimateMinutes: 300,
    followups: [{ typeId: f.world.revisaoTypeId, maxDurationMinutes: 150 }],
  });

  const balance = await f.balance();

  expect(balance).toEqual({
    capacityMinutes: 9600,
    assignedMinutes: 600,
    unassignedMinutes: 420,
    plannedMinutes: 150,
    apartMinutes: 0,
    freeMinutes: 9600 - 600 - 420 - 150,
    byType: [
      {
        typeName: null,
        color: null,
        workKind: null,
        isApart: false,
        assignedMinutes: 600,
        unassignedMinutes: 300,
        plannedMinutes: 0,
      },
      {
        typeName: 'Revisão',
        color: null,
        workKind: null,
        isApart: false,
        assignedMinutes: 0,
        unassignedMinutes: 120,
        plannedMinutes: 150,
      },
    ],
    peopleApart: [],
  });
});

test('testers are counted apart with the work of their types', async () => {
  const f = await fixture();
  const tester = await createTestUser(app.db, f.world.admin, { name: 'Tavares' });
  await f.world.run(addBoardMember, { boardId: f.world.boardId, userId: tester.id });
  await f.ok('PUT', `/boards/${f.world.boardId}/sprint-participants`, {
    userIds: [...f.participants, tester.id],
  });
  await f.team('Desenvolvimento', f.participants, [f.world.revisaoTypeId]);
  await f.team('Qualidade', [tester.id], [f.world.testeTypeId]);
  await f.world.newTask({ estimateMinutes: 240, typeId: f.world.testeTypeId });
  await f.world.newTask({
    estimateMinutes: 60,
    typeId: f.world.testeTypeId,
    assigneeIds: [tester.id],
  });
  await f.world.newTask({ estimateMinutes: 120, typeId: f.world.revisaoTypeId });
  await f.world.newTask({ estimateMinutes: 60 });

  const balance = await f.balance();

  expect(balance).toMatchObject({
    capacityMinutes: 9600,
    assignedMinutes: 0,
    unassignedMinutes: 180,
    plannedMinutes: 0,
    apartMinutes: 300,
    freeMinutes: 9600 - 180,
    peopleApart: [{ userId: tester.id, name: 'Tavares', typeNames: ['Teste'] }],
  });
  expect(balance.byType.map((type) => [type.typeName, type.isApart])).toEqual([
    ['Teste', true],
    ['Revisão', false],
    [null, false],
  ]);
});

// Regression (owner, 2026-12-03): on the team trial nobody's teams had task types, so test work
// came out of the sprint's hours. A type whose kind is Teste is apart with no team set at all.
test('test work is summed apart and never taken from what is left, without any team set', async () => {
  const f = await fixture();
  await f.ok('PATCH', `/task-types/${f.world.testeTypeId}`, { workKind: 'test' });
  await f.ok('PATCH', `/task-types/${f.world.revisaoTypeId}`, { workKind: 'review' });
  await f.world.newTask({ estimateMinutes: 240, typeId: f.world.testeTypeId });
  await f.world.newTask({
    estimateMinutes: 60,
    typeId: f.world.testeTypeId,
    assigneeIds: [f.world.member.id],
  });
  await f.world.newTask({
    estimateMinutes: 120,
    typeId: f.world.revisaoTypeId,
    followups: [{ typeId: f.world.testeTypeId, maxDurationMinutes: 30 }],
  });

  const balance = await f.balance();

  expect(balance).toMatchObject({
    capacityMinutes: 9600,
    assignedMinutes: 0,
    unassignedMinutes: 120,
    plannedMinutes: 0,
    apartMinutes: 330,
    freeMinutes: 9600 - 120,
    peopleApart: [],
  });
  expect(balance.byType).toEqual([
    {
      typeName: 'Teste',
      color: null,
      workKind: 'test',
      isApart: true,
      assignedMinutes: 60,
      unassignedMinutes: 240,
      plannedMinutes: 30,
    },
    {
      typeName: 'Revisão',
      color: null,
      workKind: 'review',
      isApart: false,
      assignedMinutes: 0,
      unassignedMinutes: 120,
      plannedMinutes: 0,
    },
  ]);
});

// Owner, 2026-12-04: "use the actual tipos". Each type's share has the colour of its Tipo chip.
test('each type carries its own colour, as its chip shows it', async () => {
  const f = await fixture();
  await f.ok('PATCH', `/task-types/${f.world.revisaoTypeId}`, { color: '#22AA55' });
  await f.world.newTask({ estimateMinutes: 120, typeId: f.world.revisaoTypeId });
  await f.world.newTask({ estimateMinutes: 60 });

  const balance = await f.balance();

  expect(balance.byType.map((type) => [type.typeName, type.color])).toEqual([
    ['Revisão', '#22AA55'],
    [null, null],
  ]);
});

// Owner, 2026-12-04: a QA person left out of the sprint's capacity. Their hours leave the total,
// and the work they have is summed apart, not taken from what is left.
test('a participant left out of the capacity has their work apart, any type', async () => {
  const f = await fixture();
  await f.ok('PUT', `/boards/${f.world.boardId}/sprint-participants/${f.world.member.id}`, {
    isCountedInCapacity: false,
  });
  await f.world.newTask({
    estimateMinutes: 600,
    typeId: f.world.revisaoTypeId,
    assigneeIds: [f.world.member.id],
  });
  await f.world.newTask({ estimateMinutes: 120, typeId: f.world.revisaoTypeId });

  const balance = await f.balance();

  expect(balance).toMatchObject({
    capacityMinutes: 4800,
    assignedMinutes: 0,
    unassignedMinutes: 120,
    apartMinutes: 600,
    freeMinutes: 4800 - 120,
  });
  expect(balance.peopleApart).toEqual([
    {
      userId: f.world.member.id,
      name: f.world.member.name,
      typeNames: [],
      isCountedInCapacity: false,
    },
  ]);
});

// Planejamento (cross-board chain): hours agreed on a task of another board for the task a board
// rule will create on this sprint. Until the rule creates it, nobody has that work.
test('Planejamento hours for tasks a rule will create on this sprint are planned work', async () => {
  const f = await fixture();
  const { board: planning, stages } = await f.world.run(createBoard, { name: 'Planejamento' });
  const other = await f.world.run(createBoard, { name: 'Outro quadro' });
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

  const planned = await f.balance();

  expect(planned).toMatchObject({ plannedMinutes: 180, freeMinutes: 9600 - 180 });
  expect(planned.byType).toEqual([
    {
      typeName: 'Revisão',
      color: null,
      workKind: null,
      isApart: false,
      assignedMinutes: 0,
      unassignedMinutes: 0,
      plannedMinutes: 180,
    },
  ]);

  await f.ok('PUT', `/tasks/${source.number}/planned-targets/${rule.id}`, {
    boardId: other.board.id,
  });
  expect((await f.balance()).plannedMinutes).toBe(0);
});

// Owner's combined design (2026-12-03): a step planned for a person counts on that person, as their
// work, before its task exists; a step nobody was picked for stays planned work.
describe('planned work with a person', () => {
  /** A rule on another board that creates a Revisão on this sprint, and a task it acts on. */
  async function ruleStep(f: Awaited<ReturnType<typeof fixture>>, minutes: number) {
    const { board: planning, stages } = await f.world.run(createBoard, { name: 'Planejamento' });
    await f.ok('POST', `/boards/${planning.id}/automations`, {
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
      estimateMinutes: minutes,
    });
    return source;
  }

  test('a rule’s step planned for someone taking part is their work, not planned', async () => {
    const f = await fixture();
    const source = await ruleStep(f, 180);
    await f.ok('PUT', `/tasks/${source.number}/planned-assignees/${f.world.revisaoTypeId}`, {
      userId: f.world.member.id,
    });

    const balance = await f.balance();

    expect(balance).toMatchObject({
      assignedMinutes: 180,
      plannedMinutes: 0,
      freeMinutes: 9600 - 180,
    });
    expect(balance.byType).toEqual([
      {
        typeName: 'Revisão',
        color: null,
        workKind: null,
        isApart: false,
        assignedMinutes: 180,
        unassignedMinutes: 0,
        plannedMinutes: 0,
      },
    ]);
  });

  test('a chain step planned for someone taking part is their work, not planned', async () => {
    const f = await fixture();
    const main = await f.world.newTask({
      estimateMinutes: 300,
      assigneeIds: [f.world.admin.id],
      followups: [{ typeId: f.world.revisaoTypeId, maxDurationMinutes: 150 }],
    });
    const shown = await f.ok('GET', `/tasks/${main.number}`);
    await f.ok('PUT', `/followups/${shown.chain.followups[0].id}/planned-assignee`, {
      userId: f.world.member.id,
    });

    const balance = await f.balance();

    expect(balance).toMatchObject({ assignedMinutes: 300 + 150, plannedMinutes: 0 });
  });

  test('a step planned for someone outside the sprint takes none of its hours', async () => {
    const f = await fixture();
    const outsider = await createTestUser(app.db, f.world.admin, { name: 'Zeca' });
    await f.world.run(addBoardMember, { boardId: f.world.boardId, userId: outsider.id });
    const source = await ruleStep(f, 180);
    await f.ok('PUT', `/tasks/${source.number}/planned-assignees/${f.world.revisaoTypeId}`, {
      userId: outsider.id,
    });

    const balance = await f.balance();

    expect(balance).toMatchObject({ assignedMinutes: 0, plannedMinutes: 0, freeMinutes: 9600 });
  });
});
