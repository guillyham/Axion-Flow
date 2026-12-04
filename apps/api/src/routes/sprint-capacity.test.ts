// Capacity reads share the permanent board/task data; no saved balances or legacy backfill.
import { buildTestApp, loginAs, createTestUser, type TestApp } from '../test/helpers.js';
import { createTaskWorld } from '../test/task-fixtures.js';
import type { BoardCapacityResponse } from '@rr/shared';
import { events } from '@rr/db';
import { and, eq, sql } from 'drizzle-orm';
let app: TestApp;
beforeAll(async () => {
  app = await buildTestApp();
});
afterAll(async () => app.close());
async function fixture(selectParticipants = true) {
  const world = await createTaskWorld(app.db);
  const cookie = await loginAs(app.app, world.admin);
  const call = async (
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    payload?: object,
    as = cookie,
  ) =>
    app.app.inject({
      method,
      url: `/api/v1${path}`,
      headers: { cookie: as },
      ...(payload ? { payload } : {}),
    });
  const ok = async (
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    payload?: object,
  ) => {
    const res = await call(method, path, payload);
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.body ? res.json() : null;
  };
  const client = await ok('POST', '/clients', { name: 'Capacity client' });
  const project = await ok('POST', '/projects', { name: 'Capacity project', clientId: client.id });
  await ok('PATCH', `/boards/${world.boardId}`, {
    isSprint: true,
    sprintStartsOn: '2026-11-02',
    sprintEndsOn: '2026-11-15',
  });
  if (selectParticipants)
    await ok('PUT', '/boards/' + world.boardId + '/sprint-participants', {
      userIds: [world.admin.id, world.member.id],
    });
  const capacity = async () => {
    const res = await call('GET', `/boards/${world.boardId}/capacity`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<BoardCapacityResponse>();
  };
  return { world, call, ok, project, capacity, cookie };
}

test('a new board can start as a sprint with both dates', async () => {
  const f = await fixture();
  const created = await f.ok('POST', '/boards', {
    name: 'Created as a sprint',
    isSprint: true,
    sprintStartsOn: '2026-12-01',
    sprintEndsOn: '2026-12-15',
  });
  expect(created).toMatchObject({
    isSprint: true,
    sprintStartsOn: '2026-12-01',
    sprintEndsOn: '2026-12-15',
  });
  expect((await f.call('GET', `/boards/${created.id}/capacity`)).statusCode).toBe(200);
});

test('new sprint boards require ordered dates', async () => {
  const f = await fixture();
  for (const dates of [
    {},
    { sprintStartsOn: '2026-12-01' },
    { sprintStartsOn: '2026-12-15', sprintEndsOn: '2026-12-01' },
  ]) {
    const refused = await f.call('POST', '/boards', {
      name: 'Invalid new sprint',
      isSprint: true,
      ...dates,
    });
    expect(refused.statusCode).toBe(400);
  }
});
test('estimates use the sprint pool once; multiple assignees each use the full estimate', async () => {
  const f = await fixture();
  await f.world.newTask({
    estimateMinutes: 600,
    assigneeIds: [f.world.admin.id, f.world.member.id],
  });
  await f.world.newTask({ estimateMinutes: null });
  const result = await f.capacity();
  expect(result.capacityMinutes).toBe(9600);
  expect(result.estimatedMinutes).toBe(600);
  expect(result.freeMinutes).toBe(9000);
  expect(result.tasksWithoutEstimate).toBe(1);
  expect(result.participants.map((p) => p.allocatedMinutes)).toEqual([600, 600]);
});
test('Backlog suggestions exclude assigned, unestimated, oversized and non-Backlog tasks', async () => {
  const f = await fixture();
  const good = await f.world.newTask({ estimateMinutes: 60, projectId: f.project.id });
  await f.world.newTask({
    estimateMinutes: 30,
    projectId: f.project.id,
    assigneeIds: [f.world.admin.id],
  });
  await f.world.newTask({ estimateMinutes: null, projectId: f.project.id });
  await f.world.newTask({ estimateMinutes: 9999, projectId: f.project.id });
  const done = await f.world.newTask({ estimateMinutes: 20, projectId: f.project.id });
  await f.ok('POST', `/tasks/${done.number}/move`, { stageId: f.world.doneId });
  const person = (await f.capacity()).participants.find((p) => p.userId === f.world.member.id)!;
  expect(person.suggestions.map((s) => s.number)).toEqual([good.number]);
});
test('development team never receives Teste after types are configured; unset types allow both', async () => {
  const f = await fixture();
  const team = await f.ok('POST', '/teams', { name: 'Development' });
  await f.ok('POST', `/teams/${team.id}/members`, { userId: f.world.member.id });
  const dev = await f.world.newTask({
    estimateMinutes: 60,
    typeId: f.world.revisaoTypeId,
    projectId: f.project.id,
  });
  await f.world.newTask({
    estimateMinutes: 30,
    typeId: f.world.testeTypeId,
    projectId: f.project.id,
  });
  const person = async () =>
    (await f.capacity()).participants.find((p) => p.userId === f.world.member.id)!;
  expect((await person()).suggestions).toHaveLength(2);
  await f.ok('PUT', `/teams/${team.id}/task-types`, { taskTypeIds: [f.world.revisaoTypeId] });
  expect((await person()).suggestions.map((s) => s.number)).toEqual([dev.number]);
});
test('capacity endpoints hide boards and people of another company', async () => {
  const f = await fixture();
  const other = await createTaskWorld(app.db);
  const cookie = await loginAs(app.app, other.admin);
  for (const path of [
    `/boards/${f.world.boardId}/capacity`,
    `/users/${f.world.member.id}/capacity`,
  ]) {
    expect((await f.call('GET', path, undefined, cookie)).statusCode).toBe(404);
  }
});

test('private project access of the recipient filters suggestions even when the viewer is admin', async () => {
  const f = await fixture();
  await f.world.newTask({ estimateMinutes: 60, projectId: f.project.id });
  await f.ok('PATCH', `/projects/${f.project.id}`, {
    isVisibleToEveryone: false,
    viewerUserIds: [],
    viewerTeamIds: [],
  });
  const data = await f.capacity();
  expect(data.participants.find((p) => p.userId === f.world.member.id)!.suggestions).toEqual([]);
  expect(data.participants.find((p) => p.userId === f.world.admin.id)!.suggestions).toHaveLength(1);
});
test('non-participants and non-sprint boards offer no suggestions; admins do not join automatically', async () => {
  const f = await fixture();
  const extra = await createTestUser(app.db, f.world.admin, { role: 'admin' });
  expect((await f.capacity()).participants.some((p) => p.userId === extra.id)).toBe(false);
  await f.ok('PATCH', `/boards/${f.world.boardId}`, { isSprint: false });
  expect((await f.capacity()).participants).toEqual([]);
  expect((await f.capacity()).capacityMinutes).toBeNull();
});
test('aborted and deleted tasks do not allocate; moving boards transfers the hours and overbooking stays allowed', async () => {
  const f = await fixture();
  const task = await f.world.newTask({ estimateMinutes: 5000, assigneeIds: [f.world.member.id] });
  expect(
    (await f.capacity()).participants.find((p) => p.userId === f.world.member.id)!.freeMinutes,
  ).toBe(-200);
  const aborted = await f.ok('POST', `/boards/${f.world.boardId}/stages`, {
    name: 'Abortada',
    timeBehaviour: 'done',
    isAborted: true,
  });
  await f.ok('POST', `/tasks/${task.number}/move`, { stageId: aborted.id });
  expect((await f.capacity()).estimatedMinutes).toBe(0);
  const another = await f.world.newTask({ estimateMinutes: 60, assigneeIds: [f.world.member.id] });
  await f.ok('DELETE', `/tasks/${another.number}`);
  expect((await f.capacity()).estimatedMinutes).toBe(0);
  const target = await f.ok('POST', '/boards', {
    name: 'Next sprint',
    memberIds: [f.world.member.id],
  });
  await f.ok('PATCH', `/boards/${target.id}`, {
    isSprint: true,
    sprintStartsOn: '2026-11-02',
    sprintEndsOn: '2026-11-15',
  });
  const moving = await f.world.newTask({ estimateMinutes: 120, assigneeIds: [f.world.member.id] });
  await f.ok('POST', `/tasks/${moving.number}/move`, {
    boardId: target.id,
    stageId: target.stages[0].id,
  });
  expect((await f.capacity()).estimatedMinutes).toBe(0);
  const moved = await f.call('GET', `/boards/${target.id}/capacity`);
  expect(moved.json().estimatedMinutes).toBe(120);
});
test('team membership and personal/company holidays immediately change participant capacity', async () => {
  const f = await fixture();
  const third = await createTestUser(app.db, f.world.admin);
  const team = await f.ok('POST', '/teams', { name: 'Sprint participants' });
  await f.ok('POST', `/teams/${team.id}/members`, { userId: third.id });
  await f.ok('POST', `/boards/${f.world.boardId}/teams`, { teamId: team.id });
  expect((await f.capacity()).capacityMinutes).toBe(9600);
  await f.ok('PUT', '/boards/' + f.world.boardId + '/sprint-participants', {
    userIds: [f.world.admin.id, f.world.member.id, third.id],
  });
  expect((await f.capacity()).capacityMinutes).toBe(14400);
  await f.ok('POST', '/holidays', { name: 'Wednesday', holidayOn: '2020-11-04', isAnnual: true });
  await f.ok('POST', '/holidays', {
    name: 'Personal Monday',
    holidayOn: '2026-11-09',
    userId: third.id,
  });
  const data = await f.capacity();
  expect(data.capacityMinutes).toBe(12480);
  expect(data.participants.find((p) => p.userId === third.id)!.capacityMinutes).toBe(3840);
});
test.each(['admin', 'manager', 'member', 'guest'] as const)(
  'permission matrix: %s can read a visible sprint and own availability; team types need editing permission',
  async (role) => {
    const f = await fixture();
    const person = await createTestUser(app.db, f.world.admin, { role });
    await f.ok('POST', `/boards/${f.world.boardId}/members`, { userId: person.id });
    const team = await f.ok('POST', '/teams', { name: 'Types matrix' });
    await f.ok('POST', `/teams/${team.id}/members`, { userId: person.id });
    const cookie = await loginAs(app.app, person);
    expect(
      (await f.call('GET', `/boards/${f.world.boardId}/capacity`, undefined, cookie)).statusCode,
    ).toBe(200);
    expect(
      (await f.call('GET', `/users/${person.id}/capacity`, undefined, cookie)).statusCode,
    ).toBe(200);
    expect(
      (
        await f.call(
          'PUT',
          `/teams/${team.id}/task-types`,
          { taskTypeIds: [f.world.testeTypeId] },
          cookie,
        )
      ).statusCode,
    ).toBe(role === 'admin' || role === 'manager' ? 200 : 403);
    expect(
      (await f.call('GET', `/users/${f.world.member.id}/capacity`, undefined, cookie)).statusCode,
    ).toBe(role === 'guest' ? 404 : 200);
  },
);
test('the generated API wiki includes capacity and team type endpoints', async () => {
  const res = await app.app.inject({ method: 'GET', url: '/api/v1/openapi.json' });
  for (const path of [
    '/api/v1/boards/{id}/capacity',
    '/api/v1/users/{id}/capacity',
    '/api/v1/teams/{id}/task-types',
  ])
    expect(res.json().paths[path]).toBeDefined();
});

test('pool overbooking is reported as a negative balance without rejecting the estimate', async () => {
  const f = await fixture();
  await f.world.newTask({ estimateMinutes: 10000 });
  expect((await f.capacity()).freeMinutes).toBe(-400);
});

test('enabled sprints require both dates and a rejected edit keeps the saved period', async () => {
  const f = await fixture();
  expect(
    (await f.call('PATCH', `/boards/${f.world.boardId}`, { sprintEndsOn: null })).statusCode,
  ).toBe(400);
  expect((await f.capacity()).endsOn).toBe('2026-11-15');
});
test('suggestions sort by largest estimate, urgency and earliest due date', async () => {
  const f = await fixture();
  const make = (estimateMinutes: number, isUrgent: boolean, desiredDueAt: string) =>
    f.world.newTask({ estimateMinutes, isUrgent, desiredDueAt, projectId: f.project.id });
  const small = await make(60, true, '2026-11-03T12:00:00Z');
  const big = await make(120, false, '2026-11-03T12:00:00Z');
  const urgentLate = await make(120, true, '2026-11-06T12:00:00Z');
  const urgentEarly = await make(120, true, '2026-11-04T12:00:00Z');
  expect(
    (await f.capacity()).participants
      .find((person) => person.userId === f.world.member.id)!
      .suggestions.map((task) => task.number),
  ).toEqual([urgentEarly.number, urgentLate.number, big.number, small.number]);
});
test('a team participant who cannot see the board is not offered its work', async () => {
  const f = await fixture();
  const guest = await createTestUser(app.db, f.world.admin, { role: 'guest' });
  const team = await f.ok('POST', '/teams', { name: 'Guest participants' });
  await f.ok('POST', `/teams/${team.id}/members`, { userId: guest.id });
  await f.ok('POST', `/boards/${f.world.boardId}/teams`, { teamId: team.id });
  await f.world.newTask({ estimateMinutes: 60, projectId: f.project.id });
  expect((await f.capacity()).participants.filter((person) => person.userId === guest.id)).toEqual(
    [],
  );
});
test('a viewer cannot read capacity or suggestions through a person on a hidden running sprint', async () => {
  const f = await fixture();
  const hidden = await f.ok('POST', '/boards', { name: 'Hidden running sprint' });
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(app.clock.now());
  await f.ok('PATCH', `/boards/${hidden.id}`, {
    isSprint: true,
    sprintStartsOn: today,
    sprintEndsOn: today,
  });
  await f.ok('PUT', '/boards/' + hidden.id + '/sprint-participants', {
    userIds: [f.world.admin.id],
  });
  const reader = await loginAs(app.app, f.world.member);
  expect((await f.call('GET', `/boards/${hidden.id}/capacity`, undefined, reader)).statusCode).toBe(
    404,
  );
  const visible = await f.call('GET', `/users/${f.world.admin.id}/capacity`, undefined, reader);
  expect(visible.statusCode).toBe(200);
  expect(
    visible.json().sprints.some((sprint: { boardId: string }) => sprint.boardId === hidden.id),
  ).toBe(false);
  expect(
    (await f.call('GET', `/users/${f.world.admin.id}/capacity`))
      .json()
      .sprints.some((sprint: { boardId: string }) => sprint.boardId === hidden.id),
  ).toBe(true);
});

// A delivered task leaves only the time worked on it in the sprint (none here), so delivering the
// main task frees its 10 h; each follow-up's reservation becomes its created task's estimate.
test('the sprint reserves pending follow-ups and replaces each reservation with the created task estimate', async () => {
  const f = await fixture();
  const main = await f.world.newTask({
    estimateMinutes: 600,
    assigneeIds: [f.world.member.id],
    followups: [
      { typeId: f.world.revisaoTypeId, maxDurationMinutes: 150 },
      { typeId: f.world.testeTypeId, maxDurationMinutes: 120 },
    ],
  });
  const planned = await f.capacity();
  expect(planned.estimatedMinutes).toBe(870);
  expect(planned.freeMinutes).toBe(8730);
  // Pending follow-ups have no assignee; only the main task allocates to its person.
  expect(planned.participants.find((p) => p.userId === f.world.member.id)!.allocatedMinutes).toBe(
    600,
  );
  const review = await f.world.deliverAndCreateFollowup(main.number);
  expect((await f.capacity()).estimatedMinutes).toBe(150 + 120);
  const current = await f.ok('GET', '/tasks/' + review.number);
  await f.ok('PATCH', '/tasks/' + review.number, {
    estimateMinutes: 90,
    expectedVersion: current.version,
  });
  expect((await f.capacity()).estimatedMinutes).toBe(90 + 120);
  await f.world.deliverAndCreateFollowup(review.number);
  expect((await f.capacity()).estimatedMinutes).toBe(120);
});

test('aborted parents release pending follow-up reservations', async () => {
  const f = await fixture();
  const main = await f.world.newTask({
    estimateMinutes: 600,
    followups: [
      { typeId: f.world.revisaoTypeId, maxDurationMinutes: 150 },
      { typeId: f.world.testeTypeId, maxDurationMinutes: 120 },
    ],
  });
  expect((await f.capacity()).estimatedMinutes).toBe(870);
  const aborted = await f.ok('POST', '/boards/' + f.world.boardId + '/stages', {
    name: 'Abortada',
    timeBehaviour: 'done',
    isAborted: true,
  });
  await f.ok('POST', '/tasks/' + main.number + '/move', { stageId: aborted.id });
  expect((await f.capacity()).estimatedMinutes).toBe(0);
});

test('a created follow-up moved to another sprint is counted there; deleting it restores its planned reservation', async () => {
  const f = await fixture();
  const main = await f.world.newTask({
    estimateMinutes: 600,
    followups: [
      { typeId: f.world.revisaoTypeId, maxDurationMinutes: 150 },
      { typeId: f.world.testeTypeId, maxDurationMinutes: 120 },
    ],
  });
  const review = await f.world.deliverAndCreateFollowup(main.number);
  const target = await f.ok('POST', '/boards', {
    name: 'Follow-up sprint',
    isSprint: true,
    sprintStartsOn: '2026-11-02',
    sprintEndsOn: '2026-11-15',
  });
  await f.ok('POST', '/tasks/' + review.number + '/move', {
    boardId: target.id,
    stageId: target.stages[0].id,
  });
  // The delivered main task leaves nothing; Teste's reservation stays here.
  expect((await f.capacity()).estimatedMinutes).toBe(120);
  expect((await f.ok('GET', '/boards/' + target.id + '/capacity')).estimatedMinutes).toBe(150);
  await f.ok('DELETE', '/tasks/' + review.number);
  expect((await f.capacity()).estimatedMinutes).toBe(150 + 120);
  expect((await f.ok('GET', '/boards/' + target.id + '/capacity')).estimatedMinutes).toBe(0);
});

test('sprint participants are explicitly selected without changing board access', async () => {
  const f = await fixture(false);
  expect((await f.capacity()).participants).toEqual([]);
  const before = await f.ok('GET', '/boards/' + f.world.boardId);
  await f.ok('PUT', '/boards/' + f.world.boardId + '/sprint-participants', {
    userIds: [f.world.member.id],
  });
  expect((await f.capacity()).capacityMinutes).toBe(4800);
  expect((await f.capacity()).participants.map((p) => p.userId)).toEqual([f.world.member.id]);
  await f.ok('PUT', '/boards/' + f.world.boardId + '/sprint-participants', { userIds: [] });
  expect((await f.capacity()).capacityMinutes).toBe(0);
  expect((await f.ok('GET', '/boards/' + f.world.boardId)).members).toEqual(before.members);
  const memberCookie = await loginAs(app.app, f.world.member);
  expect(
    (await f.call('GET', '/boards/' + f.world.boardId, undefined, memberCookie)).statusCode,
  ).toBe(200);
  expect(
    (
      await f.call(
        'PUT',
        '/boards/' + f.world.boardId + '/sprint-participants',
        { userIds: [f.world.member.id] },
        memberCookie,
      )
    ).statusCode,
  ).toBe(403);
});

test('participant selection rejects people outside the company or without board access', async () => {
  const f = await fixture();
  const outsider = await createTestUser(app.db, f.world.admin, { role: 'member' });
  const other = await createTaskWorld(app.db);
  for (const userId of [outsider.id, other.member.id]) {
    expect(
      (
        await f.call('PUT', '/boards/' + f.world.boardId + '/sprint-participants', {
          userIds: [userId],
        })
      ).statusCode,
    ).toBe(404);
  }
  expect((await f.capacity()).participants).toHaveLength(2);
});

test('participant changes are audited once and a repeated selection is a no-op', async () => {
  const f = await fixture(false);
  for (let attempt = 0; attempt < 2; attempt++) {
    await f.ok('PUT', '/boards/' + f.world.boardId + '/sprint-participants', {
      userIds: [f.world.member.id],
    });
  }
  const audit = await app.db
    .select({ payload: events.payload })
    .from(events)
    .where(
      and(eq(events.entityId, f.world.boardId), eq(events.type, 'board.sprint_participants_set')),
    );
  expect(audit).toEqual([
    { payload: { before: { userIds: [] }, after: { userIds: [f.world.member.id] } } },
  ]);
});

// Owner, 2026-12-04: Felipe is in QA, not the dev team, so his hours must not make up the
// sprint's. "Conta na capacidade do sprint" takes a participant out of it; they stay in the sprint.
test('a participant left out of the capacity stays in the sprint, and their hours leave its total', async () => {
  const f = await fixture();
  const path = `/boards/${f.world.boardId}/sprint-participants/${f.world.member.id}`;

  const saved = await f.ok('PUT', path, { isCountedInCapacity: false });

  expect(saved).toEqual({ userId: f.world.member.id, isCountedInCapacity: false });
  const capacity = await f.capacity();
  expect(capacity.participants.map((p) => [p.userId, p.isCountedInCapacity])).toEqual(
    expect.arrayContaining([
      [f.world.admin.id, true],
      [f.world.member.id, false],
    ]),
  );
  expect(capacity.capacityMinutes).toBe(4800);
  expect(capacity.balance?.capacityMinutes).toBe(4800);
  const { rows: report } = await app.db.execute(
    sql`SELECT user_id, is_counted_in_capacity FROM report_sprint_participants
        WHERE board_id = ${f.world.boardId} AND user_id = ${f.world.member.id}`,
  );
  expect(report).toEqual([{ user_id: f.world.member.id, is_counted_in_capacity: 'Não' }]);

  await f.ok('PUT', path, { isCountedInCapacity: true });
  expect((await f.capacity()).capacityMinutes).toBe(9600);
});

test('leaving a participant out is audited once, kept when the list is saved again', async () => {
  const f = await fixture();
  const path = `/boards/${f.world.boardId}/sprint-participants/${f.world.member.id}`;
  for (let attempt = 0; attempt < 2; attempt++)
    await f.ok('PUT', path, { isCountedInCapacity: false });
  await f.ok('PUT', `/boards/${f.world.boardId}/sprint-participants`, {
    userIds: [f.world.member.id, f.world.admin.id],
  });

  const audit = await app.db
    .select({ payload: events.payload })
    .from(events)
    .where(
      and(
        eq(events.entityId, f.world.boardId),
        eq(events.type, 'board.sprint_participant_capacity_set'),
      ),
    );
  expect(audit).toEqual([
    {
      payload: {
        userId: f.world.member.id,
        before: { isCountedInCapacity: true },
        after: { isCountedInCapacity: false },
      },
    },
  ]);
  const member = (await f.capacity()).participants.find((p) => p.userId === f.world.member.id);
  expect(member?.isCountedInCapacity).toBe(false);
});

test('leaving a participant out needs the right to edit the board settings, and a participant', async () => {
  const f = await fixture();
  const memberCookie = await loginAs(app.app, f.world.member);
  const path = `/boards/${f.world.boardId}/sprint-participants/${f.world.member.id}`;
  const body = { isCountedInCapacity: false };

  expect((await f.call('PUT', path, body, memberCookie)).statusCode).toBe(403);
  const outsider = await createTestUser(app.db, f.world.admin, { role: 'member' });
  const notParticipant = `/boards/${f.world.boardId}/sprint-participants/${outsider.id}`;
  expect((await f.call('PUT', notParticipant, body)).statusCode).toBe(404);
  expect((await f.call('PUT', path, { isCountedInCapacity: 'no' })).statusCode).toBe(400);
});

test('capacity and readable reports stop counting a selected person after board access is revoked', async () => {
  const f = await fixture(false);
  const guest = await createTestUser(app.db, f.world.admin, { role: 'guest' });
  const team = await f.ok('POST', '/teams', { name: 'Guest observer team' });
  await f.ok('POST', '/teams/' + team.id + '/members', { userId: guest.id });
  await f.ok('POST', '/boards/' + f.world.boardId + '/teams', { teamId: team.id });
  await f.ok('POST', '/boards/' + f.world.boardId + '/members', { userId: guest.id });
  await f.ok('PUT', '/boards/' + f.world.boardId + '/sprint-participants', { userIds: [guest.id] });
  expect((await f.capacity()).participants.map((p) => p.userId)).toEqual([guest.id]);
  await f.ok('DELETE', '/boards/' + f.world.boardId + '/members/' + guest.id);
  expect((await f.capacity()).participants).toEqual([]);
  const { rows: report } = await app.db.execute(
    sql`SELECT user_id FROM report_sprint_capacity WHERE board_id=${f.world.boardId}`,
  );
  expect(report).toEqual([]);
});

test('a 10-hour task fits people with 10 or 80 free hours; a 20-hour task fits only the latter', async () => {
  const f = await fixture();
  await f.world.newTask({ estimateMinutes: 4200, assigneeIds: [f.world.admin.id] });
  const ten = await f.world.newTask({
    title: 'Ten hours',
    estimateMinutes: 600,
    projectId: f.project.id,
  });
  const twenty = await f.world.newTask({
    title: 'Twenty hours',
    estimateMinutes: 1200,
    projectId: f.project.id,
  });
  const participants = (await f.capacity()).participants;
  const first = participants.find((person) => person.userId === f.world.admin.id)!;
  const second = participants.find((person) => person.userId === f.world.member.id)!;
  expect(first.freeMinutes).toBe(600);
  expect(second.freeMinutes).toBe(4800);
  expect(first.suggestions.map((task) => task.number)).toEqual([ten.number]);
  expect(second.suggestions.map((task) => task.number)).toEqual([twenty.number, ten.number]);
  await f.ok('PATCH', '/tasks/' + ten.number, { assigneeIds: [f.world.admin.id] });
  const updated = (await f.capacity()).participants;
  expect(updated.find((person) => person.userId === f.world.admin.id)!.freeMinutes).toBe(0);
  expect(updated.find((person) => person.userId === f.world.admin.id)!.suggestions).toEqual([]);
  expect(
    updated
      .find((person) => person.userId === f.world.member.id)!
      .suggestions.map((task) => task.number),
  ).toEqual([twenty.number]);
});
