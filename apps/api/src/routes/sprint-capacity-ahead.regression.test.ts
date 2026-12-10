// Regression (owner, 2026-12-10, sprint 161 on production: 24/11/2025 to 31/12/2026): "the livre
// values aren't [correct], those make no sense, we don't count what has passed as livre". Livre
// was the whole sprint's hours minus the work, so every past hour nobody logged read as free time.
// While a sprint runs, Capacidade now counts from today (the company's day) to its last day: the
// hours of those days, less time off; the time logged from today; what is left of each open task.
// Days already gone count for nothing, on both sides. Equipes counts the same way (rule:
// apps/api/src/capacity/person-load.ts).
import { localDate, type BoardCapacityResponse } from '@rr/shared';
import { createBoard, addBoardMember } from '../commands/boards.js';
import { createTask, moveTask } from '../commands/tasks.js';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld } from '../test/task-fixtures.js';

let app: TestApp;
beforeAll(async () => {
  app = await buildTestApp();
});
afterAll(async () => app.close());

/** The day `days` after `day` (before, when negative). */
function plus(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Three hours every day of the week, so the numbers are days × 180 minutes. */
const threeHoursEveryDay = {
  days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(
    (weekday) => ({
      weekday,
      workMinutes: 180,
      startsAt: '09:00',
      endsAt: '12:00',
      lunchStartsAt: null,
      lunchEndsAt: null,
    }),
  ),
};

async function halfGoneSprint() {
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
  const today = localDate(app.clock.now(), 'America/Sao_Paulo');
  await ok('PUT', `/users/${person.id}/work-schedule`, threeHoursEveryDay);
  // Time off: two days already gone, and two days ahead.
  await ok('POST', `/users/${person.id}/time-off`, {
    startsOn: plus(today, -8),
    endsOn: plus(today, -7),
  });
  await ok('POST', `/users/${person.id}/time-off`, {
    startsOn: plus(today, 5),
    endsOn: plus(today, 6),
  });

  // The sprint: 10 days gone, today and 9 more.
  const sprint = world.boardId;
  await ok('PATCH', `/boards/${sprint}`, {
    isSprint: true,
    sprintStartsOn: plus(today, -10),
    sprintEndsOn: plus(today, 9),
  });
  await ok('PUT', `/boards/${sprint}/sprint-participants`, { userIds: [person.id] });
  const task = (boardId: string, title: string, estimateMinutes: number, assigned = true) =>
    world.run(createTask, {
      boardId,
      projectId: world.projectId,
      title,
      estimateMinutes,
      assigneeIds: assigned ? [person.id] : [],
    });
  const worked = (number: number, workedOn: string, minutes: number) =>
    ok('POST', `/tasks/${number}/time-entries`, {
      userId: person.id,
      workedOn,
      durationSeconds: minutes * 60,
    });
  // Open, 10 h: 2 h worked three days ago, 1 h today, 7 h left.
  const started = await task(sprint, 'Começada', 600);
  await worked(started.number, plus(today, -3), 120);
  await worked(started.number, today, 60);
  // Delivered two days ago after 5 h: nothing of it is ahead.
  const delivered = await task(sprint, 'Entregue', 300);
  await worked(delivered.number, plus(today, -2), 300);
  await world.run(moveTask, { number: delivered.number, stageId: world.doneId });
  // Open, 4 h, not started.
  await task(sprint, 'Por fazer', 240);
  // Open, 2 h, nobody has it.
  await task(sprint, 'Sem ninguém', 120, false);

  // A parallel sprint, from 4 days ago to 13 days ahead, with a 10 h task.
  const parallel = await world.run(createBoard, { name: 'Sprint paralelo' });
  await world.run(addBoardMember, { boardId: parallel.board.id, userId: person.id });
  await ok('PATCH', `/boards/${parallel.board.id}`, {
    isSprint: true,
    sprintStartsOn: plus(today, -4),
    sprintEndsOn: plus(today, 13),
  });
  await ok('PUT', `/boards/${parallel.board.id}/sprint-participants`, { userIds: [person.id] });
  await task(parallel.board.id, 'Do paralelo', 600);

  const team = await ok('POST', '/teams', { name: 'Equipe do sprint' });
  await ok('POST', `/teams/${team.id}/members`, { userId: person.id });
  return { ok, person, sprint, today, teamId: team.id as string };
}

test('while a sprint runs, Livre counts the days ahead, not the days gone', async () => {
  const f = await halfGoneSprint();
  const capacity: BoardCapacityResponse = await f.ok('GET', `/boards/${f.sprint}/capacity`);
  const person = capacity.participants.find((p) => p.userId === f.person.id)!;

  // The header keeps the sprint's dates; the numbers say where they count from.
  expect([capacity.startsOn, capacity.endsOn]).toEqual([plus(f.today, -10), plus(f.today, 9)]);
  expect(capacity.countsFrom).toBe(f.today);
  // Today and 9 more days, less the 2 days off ahead: 8 days of 3 h. (Before: the whole sprint,
  // 20 days less 4 days off, 2,880 min.)
  expect(person.capacityMinutes).toBe(8 * 180);
  const byTitle = (title: string) => person.tasks.find((task) => task.title === title);
  // The time logged today and the 7 h left (before: also the 2 h of three days ago).
  expect(byTitle('Começada')).toMatchObject({
    workedMinutes: 180,
    remainingMinutes: 420,
    allocatedMinutes: 480,
    allocatedWorkedMinutes: 60,
    allocatedRemainingMinutes: 420,
  });
  // Delivered before today: nothing ahead (before: its 5 h).
  expect(byTitle('Entregue')).toBeUndefined();
  expect(byTitle('Por fazer')?.allocatedMinutes).toBe(240);
  // The parallel sprint's 10 h, spread over its own days ahead (12 working days), of which 8 fall
  // in this sprint's days ahead: 400 min (before: 450, by the days the two sprints share).
  expect(byTitle('Do paralelo')?.allocatedMinutes).toBe(400);
  // 1,440 − (480 + 240 + 400) (before: 2,880 − 1,590 = 1,290).
  expect(person.allocatedMinutes).toBe(1_120);
  expect(person.freeMinutes).toBe(320);

  // The card at the top reads the same days: capacity − com responsável − sem responsável.
  expect(capacity.balance).toMatchObject({
    capacityMinutes: 1_440,
    assignedMinutes: 1_120,
    unassignedMinutes: 120,
    plannedMinutes: 0,
    freeMinutes: 200,
  });
  // The pool: the board's work from today (the 1 h logged today, 7 h, 4 h and 2 h left).
  expect([capacity.capacityMinutes, capacity.estimatedMinutes, capacity.freeMinutes]).toEqual([
    1_440,
    60 + 420 + 240 + 120,
    1_440 - 840,
  ]);
});

test('Equipes counts the same days ahead as Capacidade', async () => {
  const f = await halfGoneSprint();
  const overview = await f.ok('GET', '/teams/overview');
  const row = overview.teams
    .find((team: { id: string }) => team.id === f.teamId)
    .people.find((person: { userId: string }) => person.userId === f.person.id);
  // Both running sprints as one stretch, from today to the parallel sprint's end: 14 days less 2
  // off, the work as above but the parallel sprint whole (all its days ahead are in the stretch).
  expect(row.availability).toMatchObject({
    period: 'sprint',
    startsOn: f.today,
    endsOn: plus(f.today, 13),
    capacityMinutes: 12 * 180,
    allocatedMinutes: 480 + 240 + 600,
    freeMinutes: 12 * 180 - 1_320,
    // Only the time off ahead is in these days.
    timeOff: [{ startsOn: plus(f.today, 5), endsOn: plus(f.today, 6) }],
  });
});

test('a sprint that has not started, or has ended, still counts all its days', async () => {
  const f = await halfGoneSprint();
  for (const [startsIn, endsIn] of [
    [3, 9],
    [-20, -12],
  ] as const) {
    await f.ok('PATCH', `/boards/${f.sprint}`, {
      sprintStartsOn: plus(f.today, startsIn),
      sprintEndsOn: plus(f.today, endsIn),
    });
    const capacity: BoardCapacityResponse = await f.ok('GET', `/boards/${f.sprint}/capacity`);
    expect(capacity.countsFrom).toBeNull();
    const person = capacity.participants.find((p) => p.userId === f.person.id)!;
    const days = endsIn - startsIn + 1;
    const daysOff = startsIn > 0 ? 2 : 0;
    expect(person.capacityMinutes).toBe((days - daysOff) * 180);
  }
});
