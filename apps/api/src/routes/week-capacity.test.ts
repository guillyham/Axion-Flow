// A person's capacity this week (Equipes › Capacidade when no sprint runs for them): the hours of
// their work schedule in the company's current week, minus time off and holidays, against the full
// estimate of each open task assigned to them that the viewer sees.
import {
  defaultWorkSchedule,
  localDate,
  sprintCapacityMinutes,
  weekContaining,
  weekdays,
} from '@rr/shared';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld } from '../test/task-fixtures.js';
import { addDays } from '../charts/calendar-days.js';

let app: TestApp;
beforeAll(async () => {
  app = await buildTestApp();
});
afterAll(async () => app.close());

/** One hour every day of the week, so the week holds 7 h whichever week the clock is in. */
const hourEveryDay = {
  days: weekdays.map((weekday) => ({
    weekday,
    workMinutes: 60,
    startsAt: '09:00',
    endsAt: '10:00',
    lunchStartsAt: null,
    lunchEndsAt: null,
  })),
};

async function fixture() {
  const world = await createTaskWorld(app.db);
  const cookie = await loginAs(app.app, world.admin);
  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: object) =>
    app.app.inject({
      method,
      url: `/api/v1${path}`,
      headers: { cookie },
      ...(payload ? { payload } : {}),
    });
  const ok = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: object) => {
    const res = await call(method, path, payload);
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.body ? res.json() : null;
  };
  const weekOf = async (userId: string) => (await ok('GET', `/users/${userId}/capacity`)).week;
  const overviewPerson = async (teamId: string, userId: string) => {
    const overview = await ok('GET', '/teams/overview');
    const team = overview.teams.find((candidate: { id: string }) => candidate.id === teamId);
    return team.people.find((person: { userId: string }) => person.userId === userId);
  };
  return { world, call, ok, weekOf, overviewPerson };
}

test('without a saved work schedule the week counts the 8 h Monday-to-Friday default', async () => {
  const f = await fixture();
  const period = weekContaining(localDate(app.clock.now(), 'America/Sao_Paulo'));
  const week = await f.weekOf(f.world.member.id);
  expect(week).toMatchObject({
    hasWorkSchedule: false,
    capacityMinutes: sprintCapacityMinutes(period),
    freeMinutes: sprintCapacityMinutes(period),
    allocatedMinutes: 0,
  });
});

test('the week runs Monday to Sunday in the company time zone and counts the schedule hours', async () => {
  const f = await fixture();
  await f.ok('PUT', `/users/${f.world.member.id}/work-schedule`, hourEveryDay);
  const week = await f.weekOf(f.world.member.id);
  expect(week).toMatchObject({
    ...weekContaining(localDate(app.clock.now(), 'America/Sao_Paulo')),
    hasWorkSchedule: true,
    capacityMinutes: 7 * 60,
    allocatedMinutes: 0,
    freeMinutes: 7 * 60,
  });
});

test('open assigned tasks allocate their full estimate; delivered ones do not; overload is negative', async () => {
  const f = await fixture();
  await f.ok('PUT', `/users/${f.world.member.id}/work-schedule`, hourEveryDay);
  await f.world.newTask({ estimateMinutes: 300, assigneeIds: [f.world.member.id] });
  const shared = await f.world.newTask({
    estimateMinutes: 240,
    assigneeIds: [f.world.member.id, f.world.admin.id],
  });
  expect(await f.weekOf(f.world.member.id)).toMatchObject({
    allocatedMinutes: 540,
    freeMinutes: 420 - 540,
  });
  await f.ok('POST', `/tasks/${shared.number}/move`, { stageId: f.world.doneId });
  expect(await f.weekOf(f.world.member.id)).toMatchObject({
    allocatedMinutes: 300,
    freeMinutes: 120,
  });
});

test('the week lists the tasks behind its hours, biggest first, like a sprint participant', async () => {
  const f = await fixture();
  await f.ok('PUT', `/users/${f.world.member.id}/work-schedule`, hourEveryDay);
  const small = await f.world.newTask({ estimateMinutes: 60, assigneeIds: [f.world.member.id] });
  const big = await f.world.newTask({ estimateMinutes: 300, assigneeIds: [f.world.member.id] });
  await f.world.newTask({ assigneeIds: [f.world.member.id] }); // no estimate: takes nothing
  const delivered = await f.world.newTask({
    estimateMinutes: 120,
    assigneeIds: [f.world.member.id],
  });
  await f.ok('POST', `/tasks/${delivered.number}/move`, { stageId: f.world.doneId });

  const week = await f.weekOf(f.world.member.id);

  expect(week.allocatedMinutes).toBe(360);
  expect(week.tasks).toEqual([
    {
      number: big.number,
      title: expect.any(String),
      boardName: expect.any(String),
      isOnThisBoard: true,
      hasEstimate: true,
      estimateMinutes: 300,
      isOpen: true,
      isPlanned: false,
      workedMinutes: 0,
      remainingMinutes: 300,
      isOverEstimate: false,
      allocatedMinutes: 300,
      allocatedWorkedMinutes: 0,
      allocatedRemainingMinutes: 300,
    },
    expect.objectContaining({ number: small.number, allocatedMinutes: 60 }),
  ]);
});

test('a week task keeps its whole estimate and splits it into worked and still to do', async () => {
  const f = await fixture();
  await f.ok('PUT', `/users/${f.world.member.id}/work-schedule`, hourEveryDay);
  const today = localDate(app.clock.now(), 'America/Sao_Paulo');
  const worked = (number: number, minutes: number) =>
    f.ok('POST', `/tasks/${number}/time-entries`, {
      userId: f.world.member.id,
      workedOn: today,
      durationSeconds: minutes * 60,
    });
  const halfway = await f.world.newTask({ estimateMinutes: 720, assigneeIds: [f.world.member.id] });
  await worked(halfway.number, 300);
  const over = await f.world.newTask({ estimateMinutes: 720, assigneeIds: [f.world.member.id] });
  await worked(over.number, 840);
  // Someone else's time on the task is theirs, not this person's.
  await f.ok('POST', `/tasks/${halfway.number}/time-entries`, {
    userId: f.world.admin.id,
    workedOn: today,
    durationSeconds: 3600,
  });

  const week = await f.weekOf(f.world.member.id);

  // The week's rule is unchanged: each open task takes its whole estimate.
  expect(week.allocatedMinutes).toBe(720 + 720);
  const byNumber = (number: number) =>
    week.tasks.find((task: { number: number }) => task.number === number);
  expect(byNumber(halfway.number)).toMatchObject({
    workedMinutes: 300,
    remainingMinutes: 420,
    isOverEstimate: false,
    allocatedMinutes: 720,
    allocatedWorkedMinutes: 300,
    allocatedRemainingMinutes: 420,
  });
  expect(byNumber(over.number)).toMatchObject({
    workedMinutes: 840,
    remainingMinutes: 0,
    isOverEstimate: true,
    allocatedMinutes: 720,
    allocatedWorkedMinutes: 720,
    allocatedRemainingMinutes: 0,
  });
});

test('time off for the whole week leaves no hours', async () => {
  const f = await fixture();
  await f.ok('PUT', `/users/${f.world.member.id}/work-schedule`, hourEveryDay);
  const week = weekContaining(localDate(app.clock.now(), 'America/Sao_Paulo'));
  await f.ok('POST', `/users/${f.world.member.id}/time-off`, week);
  expect((await f.weekOf(f.world.member.id)).capacityMinutes).toBe(0);
});

test('a bot has no week capacity', async () => {
  const f = await fixture();
  const bot = await f.ok('POST', '/integrations/bots', { name: 'Leitor de capacidade' });
  expect(await f.weekOf(bot.id)).toBeNull();
});

test('in a running sprint Equipes counts the sprint pool, which assumes 8 h a day without a schedule', async () => {
  const f = await fixture();
  const team = await f.ok('POST', '/teams', { name: 'Sprint sem jornada' });
  await f.ok('POST', `/teams/${team.id}/members`, { userId: f.world.member.id });
  const today = localDate(app.clock.now(), 'America/Sao_Paulo');
  await f.ok('PATCH', `/boards/${f.world.boardId}`, {
    isSprint: true,
    sprintStartsOn: today,
    sprintEndsOn: today,
  });
  await f.ok('PUT', `/boards/${f.world.boardId}/sprint-participants`, {
    userIds: [f.world.member.id],
  });
  const person = await f.overviewPerson(team.id, f.world.member.id);
  const board = (await f.ok('GET', `/boards/${f.world.boardId}/capacity`)).participants[0];
  expect(person.availability).toMatchObject({
    period: 'sprint',
    hasWorkSchedule: false,
    capacityMinutes: board.capacityMinutes,
    freeMinutes: board.freeMinutes,
  });
});

test('Equipes shows the week when no sprint runs for the person, and the sprint when one does', async () => {
  const f = await fixture();
  await f.ok('PUT', `/users/${f.world.member.id}/work-schedule`, hourEveryDay);
  await f.world.newTask({ estimateMinutes: 60, assigneeIds: [f.world.member.id] });
  const team = await f.ok('POST', '/teams', { name: 'Capacidade semanal' });
  await f.ok('POST', `/teams/${team.id}/members`, { userId: f.world.member.id });

  const weekPerson = await f.overviewPerson(team.id, f.world.member.id);
  expect(weekPerson.availability).toMatchObject({
    period: 'week',
    sprintNames: [],
    hasWorkSchedule: true,
    capacityMinutes: 420,
    allocatedMinutes: 60,
    freeMinutes: 360,
  });

  const today = localDate(app.clock.now(), 'America/Sao_Paulo');
  const board = await f.ok('PATCH', `/boards/${f.world.boardId}`, {
    isSprint: true,
    sprintStartsOn: today,
    sprintEndsOn: today,
  });
  await f.ok('PUT', `/boards/${f.world.boardId}/sprint-participants`, {
    userIds: [f.world.member.id],
  });
  const sprintPerson = await f.overviewPerson(team.id, f.world.member.id);
  expect(sprintPerson.availability).toMatchObject({
    period: 'sprint',
    sprintNames: [board.name],
    startsOn: today,
    endsOn: today,
    hasWorkSchedule: true,
    capacityMinutes: 60,
    allocatedMinutes: 60,
    freeMinutes: 0,
  });
});

test('without a sprint the week suggests unassigned Backlog tasks that fit, from boards the person sees', async () => {
  const f = await fixture();
  await f.ok('PUT', `/users/${f.world.member.id}/work-schedule`, hourEveryDay);
  // Suggestions need a project the person can access, as in sprints.
  const client = await f.ok('POST', '/clients', { name: 'Cliente semanal' });
  const { id: projectId } = await f.ok('POST', '/projects', {
    name: 'Projeto semanal',
    clientId: client.id,
  });
  const fits = await f.world.newTask({ estimateMinutes: 120, projectId });
  await f.world.newTask({ estimateMinutes: 600, projectId }); // more than the 7 h free
  await f.world.newTask({ estimateMinutes: 60, projectId, assigneeIds: [f.world.admin.id] });
  const hidden = await f.ok('POST', '/boards', { name: 'Diretoria' });
  await f.ok('POST', '/tasks', {
    boardId: hidden.id,
    title: 'Oculta',
    estimateMinutes: 60,
    projectId,
  });

  const week = await f.weekOf(f.world.member.id);
  expect(week.suggestions.map((task: { number: number }) => task.number)).toEqual([fits.number]);
  expect(week.suggestions[0]).toMatchObject({ boardName: expect.any(String), canAssign: true });
});

test('a person in a running sprint gets the sprint suggestions, not the week ones', async () => {
  const f = await fixture();
  await f.world.newTask({ estimateMinutes: 60 });
  const today = localDate(app.clock.now(), 'America/Sao_Paulo');
  await f.ok('PATCH', `/boards/${f.world.boardId}`, {
    isSprint: true,
    sprintStartsOn: today,
    sprintEndsOn: today,
  });
  await f.ok('PUT', `/boards/${f.world.boardId}/sprint-participants`, {
    userIds: [f.world.member.id],
  });
  const capacity = await f.ok('GET', `/users/${f.world.member.id}/capacity`);
  expect(capacity.sprints).toHaveLength(1);
  expect(capacity.week.suggestions).toEqual([]);
});

/** Eight and a half hours Monday to Friday: 42h30 a week. */
const eightAndHalfWeekdays = {
  days: defaultWorkSchedule().map((day) =>
    day.workMinutes === 0 ? day : { ...day, workMinutes: 510, endsAt: '17:30' },
  ),
};

test('Equipes names the time off that falls in the week shown, with its own dates', async () => {
  const f = await fixture();
  await f.ok('PUT', `/users/${f.world.member.id}/work-schedule`, hourEveryDay);
  const team = await f.ok('POST', '/teams', { name: 'Semana com folga' });
  await f.ok('POST', `/teams/${team.id}/members`, { userId: f.world.member.id });
  const week = weekContaining(localDate(app.clock.now(), 'America/Sao_Paulo'));
  // From Tuesday into the next week: only Monday is left to work.
  const timeOff = { startsOn: addDays(week.startsOn, 1), endsOn: addDays(week.endsOn, 7) };
  await f.ok('POST', `/users/${f.world.member.id}/time-off`, timeOff);
  // Time off already over, or still to come, is not this week's.
  await f.ok('POST', `/users/${f.world.member.id}/time-off`, {
    startsOn: addDays(week.startsOn, -14),
    endsOn: addDays(week.startsOn, -10),
  });
  await f.ok('POST', `/users/${f.world.member.id}/time-off`, {
    startsOn: addDays(week.endsOn, 20),
    endsOn: addDays(week.endsOn, 30),
  });

  const person = await f.overviewPerson(team.id, f.world.member.id);

  expect(person.availability).toMatchObject({
    period: 'week',
    capacityMinutes: 60,
    timeOff: [timeOff],
  });
});

test('Equipes sends no time off for a person with none in the period', async () => {
  const f = await fixture();
  const team = await f.ok('POST', '/teams', { name: 'Semana sem folga' });
  await f.ok('POST', `/teams/${team.id}/members`, { userId: f.world.member.id });

  const person = await f.overviewPerson(team.id, f.world.member.id);

  expect(person.availability.timeOff).toEqual([]);
});

// Bug, 2026-12-09: someone on férias showed "Xh / 42h30 · Yh livres" in Equipes. Equipes counts a
// running sprint as a whole, so a week of férias in a two-week sprint at 8h30 a day only took the
// sprint from 85 h to 42h30, and nothing in the cell said why. The time off now comes with it.
test('in a sprint longer than the week, the time off in the sprint comes with its hours', async () => {
  const f = await fixture();
  await f.ok('PUT', `/users/${f.world.member.id}/work-schedule`, eightAndHalfWeekdays);
  const team = await f.ok('POST', '/teams', { name: 'Sprint com férias' });
  await f.ok('POST', `/teams/${team.id}/members`, { userId: f.world.member.id });
  const today = localDate(app.clock.now(), 'America/Sao_Paulo');
  const week = weekContaining(today);
  const sprint = { startsOn: week.startsOn, endsOn: addDays(week.endsOn, 7) };
  await f.ok('PATCH', `/boards/${f.world.boardId}`, {
    isSprint: true,
    sprintStartsOn: sprint.startsOn,
    sprintEndsOn: sprint.endsOn,
  });
  await f.ok('PUT', `/boards/${f.world.boardId}/sprint-participants`, {
    userIds: [f.world.member.id],
  });
  const vacation = { startsOn: week.startsOn, endsOn: week.endsOn };
  await f.ok('POST', `/users/${f.world.member.id}/time-off`, vacation);

  const person = await f.overviewPerson(team.id, f.world.member.id);

  // The sprint counts from today (owner, 2026-12-10: days gone are not free time); the rest of
  // this week is vacation, so its hours are next week's five days.
  expect(person.availability).toMatchObject({
    period: 'sprint',
    startsOn: today,
    endsOn: sprint.endsOn,
    capacityMinutes: 5 * 510,
    timeOff: [vacation],
  });
});
