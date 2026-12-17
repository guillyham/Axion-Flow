// Bug 2026-12-17 (owner: "we are only considering tasks that have been paused to count time"): the
// totals over many tasks added up stopped time only. Every total counts a running timer up to now,
// on its person's working hours, each part on its day, as pausing it would save it.
import { tasks } from '@rr/db';
import { weekdays } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { readWeekWithSuggestions } from '../capacity/week-capacity.js';
import { userActor } from '../commands/users.js';
import { timeTotals } from '../search/time-totals.js';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';

const HOUR = 3600;

let t: TestApp;
let cookie: string;
let admin: Awaited<ReturnType<typeof seedCompany>>['admin'];
let boardId: string;
let runningProjectId: string;
let stoppedProjectId: string;
let runningNumber: number;
let stoppedNumber: number;

async function call(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object): Promise<any> {
  const response = await t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json();
}

function at(instant: string) {
  t.clock.advance(Date.parse(instant) - t.clock.now().getTime());
}

async function newTask(projectId: string, title: string): Promise<number> {
  const task = await call('POST', '/tasks', {
    boardId,
    projectId,
    title,
    estimateMinutes: 600,
    assigneeIds: [admin.id],
  });
  return task.number;
}

beforeAll(async () => {
  t = await buildTestApp();
  admin = (await seedCompany(t.db, { timezone: 'America/Sao_Paulo' })).admin;
  cookie = await loginAs(t.app, admin);
  at('2026-12-02T18:30:00Z'); // Wednesday 15:30: an hour left of the shift.
  runningProjectId = await createTestProject(t.db, admin);
  stoppedProjectId = await createTestProject(t.db, admin);
  boardId = (
    await call('POST', '/boards', {
      name: 'Sprint',
      isSprint: true,
      sprintStartsOn: '2026-11-30',
      sprintEndsOn: '2026-12-11',
    })
  ).id;
  await call('POST', `/boards/${boardId}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  await call('PUT', `/boards/${boardId}/sprint-participants`, { userIds: [admin.id] });
  await call('PUT', `/users/${admin.id}/work-schedule`, {
    days: weekdays.map((weekday) => ({
      weekday,
      workMinutes: weekday === 'saturday' || weekday === 'sunday' ? 0 : 450,
      startsAt: '08:00',
      endsAt: '16:30',
      lunchStartsAt: '12:00',
      lunchEndsAt: '13:00',
    })),
  });
  runningNumber = await newTask(runningProjectId, 'Left running overnight');
  stoppedNumber = await newTask(stoppedProjectId, 'Two hours by hand');
  await call('POST', `/tasks/${stoppedNumber}/time-entries`, {
    workedOn: '2026-12-02',
    durationSeconds: 2 * HOUR,
  });
  await call('POST', `/tasks/${runningNumber}/timer/start`);
  // Thursday 10:00: an hour of Wednesday and two of Thursday, so more than the other task.
  at('2026-12-03T13:00:00Z');
});
afterAll(async () => {
  await t?.close();
});

test('the project page counts the running timer', async () => {
  expect((await call('GET', `/projects/${runningProjectId}`)).workedSeconds).toBe(3 * HOUR);
  expect((await call('GET', `/projects/${stoppedProjectId}`)).workedSeconds).toBe(2 * HOUR);
});

test.each(['workedHours', 'activity'])('the project list counts it, sorted by %s', async (sort) => {
  const { items } = await call('GET', `/projects/summaries?sort=${sort}&direction=desc`);

  const first = items[0];
  expect(first.id).toBe(runningProjectId);
  expect(first.totals).toMatchObject({ workedSeconds: 3 * HOUR, remainingSeconds: 7 * HOUR });
  expect(first.activitySeconds).toBe(3 * HOUR);
  expect(first.activityByDay.slice(-2)).toEqual([1 * HOUR, 2 * HOUR]);
  expect(items[1]).toMatchObject({ id: stoppedProjectId, activitySeconds: 2 * HOUR });
});

test.each(['workedHours', 'activity'])('the client list counts it, sorted by %s', async (sort) => {
  const { clientId } = await call('GET', `/projects/${runningProjectId}`);

  const { items } = await call('GET', `/clients/summaries?sort=${sort}&direction=desc`);

  const client = items.find((item: { id: string }) => item.id === clientId);
  expect(client.totals.workedSeconds).toBe(3 * HOUR);
  expect(client.activitySeconds).toBe(3 * HOUR);
  expect(client.activityByDay.at(-1)).toBe(2 * HOUR);
});

test.each(['activity', 'progress'])(
  'the task table sorts it by %s with that time',
  async (sort) => {
    const { items } = await call('GET', `/tasks/table?filter=all&sort=${sort}&direction=desc`);

    expect(items.map((task: any) => [task.number, task.workedSeconds])).toEqual([
      [runningNumber, 3 * HOUR],
      [stoppedNumber, 2 * HOUR],
    ]);
  },
);

test('the sprint’s capacity takes it from what is left of the task', async () => {
  const sprint = await call('GET', `/boards/${boardId}/capacity`);

  const tasksOfPerson = sprint.participants[0].tasks;
  expect(tasksOfPerson.find((task: any) => task.number === runningNumber)).toMatchObject({
    workedMinutes: 180,
    remainingMinutes: 420,
    // The sprint counts from today on: today's two hours, and what is left.
    allocatedWorkedMinutes: 120,
    allocatedMinutes: 540,
  });
  // The other task: nothing worked today, 480 left.
  expect(sprint.estimatedMinutes).toBe(540 + 480);
});

test('the person’s week splits the task’s estimate with it', async () => {
  const week = await readWeekWithSuggestions(t.db, userActor(admin), admin.id, t.clock.now(), {
    suggest: false,
  });

  expect(week!.tasks.find((task) => task.number === runningNumber)).toMatchObject({
    workedMinutes: 180,
    remainingMinutes: 420,
    allocatedWorkedMinutes: 180,
  });
});

test('Perguntar counts it, and only the part of the days asked about', async () => {
  const hoursIn = async (from: string, to: string) => {
    const answer = await timeTotals(
      t.db,
      userActor(admin),
      eq(tasks.boardId, boardId),
      { peopleIds: [], period: { from, to } },
      t.clock.now(),
    );
    const { hours, taskCount, people } = answer.totals;
    return { hours, taskCount, people: people.map((person) => person.hours) };
  };

  expect(await hoursIn('2026-12-01', '2026-12-03')).toEqual({
    hours: 5,
    taskCount: 2,
    people: [5],
  });
  expect(await hoursIn('2026-12-03', '2026-12-03')).toEqual({
    hours: 2,
    taskCount: 1,
    people: [2],
  });
  expect(await hoursIn('2026-12-01', '2026-12-01')).toEqual({ hours: 0, taskCount: 0, people: [] });
});
