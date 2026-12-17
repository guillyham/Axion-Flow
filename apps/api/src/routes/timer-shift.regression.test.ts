// Play remains an audited action outside the saved shift, but only scheduled seconds count.
import { events } from '@rr/db';
import { weekdays } from '@rr/shared';
import { eq, sql } from 'drizzle-orm';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';

let testApp: TestApp;
let cookie: string;
let userId: string;
let boardId: string;
let projectId: string;
let number: number;
let companyId: string;

async function call(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) {
  const response = await testApp.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json();
}
function at(instant: string) {
  testApp.clock.advance(Date.parse(instant) - testApp.clock.now().getTime());
}

beforeAll(async () => {
  testApp = await buildTestApp();
  const company = await seedCompany(testApp.db, { timezone: 'America/Sao_Paulo' });
  userId = company.admin.id;
  companyId = company.admin.companyId;
  cookie = await loginAs(testApp.app, company.admin);
  projectId = await createTestProject(testApp.db, company.admin);
  const board = await call('POST', '/boards', { name: 'Scheduled timers' });
  boardId = board.id;
  await call('POST', `/boards/${boardId}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  await call('PUT', `/users/${userId}/work-schedule`, {
    days: weekdays.map((weekday) => ({
      weekday,
      workMinutes: weekday === 'saturday' || weekday === 'sunday' ? 0 : 510,
      startsAt: '08:00',
      endsAt: '16:30',
      lunchStartsAt: '12:00',
      lunchEndsAt: '13:00',
    })),
  });
});
afterAll(async () => {
  await testApp?.close();
});
beforeEach(async () => {
  at('2026-12-02T10:54:00Z'); // Wednesday 07:54 in the company zone.
  const task = await call('POST', '/tasks', {
    boardId,
    projectId,
    title: 'Do not count before the shift',
  });
  number = task.number;
});

test('07:54 play is logged but 07:59 pause saves zero seconds', async () => {
  const started = await call('POST', `/tasks/${number}/timer/start`);
  at('2026-12-02T10:59:00Z');
  const entries = await call('GET', '/time-entries?from=2026-12-02&to=2026-12-02');
  expect(
    entries.items.find((entry: { id: string }) => entry.id === started.entry.id).durationSeconds,
  ).toBe(0);
  const taskTime = await call('GET', `/tasks/${number}/time`);
  expect(taskTime.people[0].runningTime).toMatchObject({
    seconds: 0,
    countingUntil: null,
    nextChangeAt: '2026-12-02T11:00:00.000Z',
  });
  const boardTime = await call('GET', `/boards/${boardId}/time`);
  expect(
    boardTime.items.find((task: { taskNumber: number }) => task.taskNumber === number).running[0]
      .runningTime.seconds,
  ).toBe(0);
  const report = await call('POST', '/reports/hours', {
    from: '2026-12-02',
    to: '2026-12-02',
    boardId,
    tagIds: [],
  });
  expect(report.totalSeconds).toBe(0);
  const stopped = await call('POST', `/tasks/${number}/timer/pause`);
  expect(stopped.items[0].durationSeconds).toBe(0);
  const history = await testApp.db
    .select({ type: events.type })
    .from(events)
    .where(eq(events.entityId, started.entry.id));
  expect(history.map((event) => event.type)).toEqual(['time_entry.started', 'time_entry.stopped']);
});

test('play before the shift counts only after 08:00, and live read agrees with pause', async () => {
  await call('POST', `/tasks/${number}/timer/start`);
  at('2026-12-02T11:02:00Z');
  const days = await call('GET', `/tasks/${number}/time/days`);
  expect(days.items[0].timerSeconds).toBe(120);
  const stopped = await call('POST', `/tasks/${number}/timer/pause`);
  expect(stopped.items[0].durationSeconds).toBe(120);
  const time = await call('GET', `/tasks/${number}/time`);
  expect(time.workedSeconds).toBe(120);
});

test('lunch and the time after 16:30 add no timer seconds', async () => {
  at('2026-12-02T14:59:00Z'); // 11:59 local.
  await call('POST', `/tasks/${number}/timer/start`);
  at('2026-12-02T19:40:00Z'); // 16:40 local.
  const stopped = await call('POST', `/tasks/${number}/timer/pause`);
  expect(stopped.items[0].durationSeconds).toBe(60 + 3.5 * 3600);
});

test.each([
  ['2026-12-02T10:54:00Z', '2026-12-02T10:59:00Z', 0],
  ['2026-12-02T10:54:00Z', '2026-12-02T11:02:00Z', 120],
  ['2026-12-02T14:59:00Z', '2026-12-02T19:40:00Z', 12660],
  ['2026-12-02T19:29:00Z', '2026-12-03T11:01:00Z', 120],
  ['2026-12-05T11:00:00Z', '2026-12-06T19:00:00Z', 0],
])(
  'spreadsheet timer calculation agrees with scheduled seconds: %s',
  async (start, end, expected) => {
    const { rows: result } = await testApp.db.execute(
      sql`SELECT counted_timer_seconds(${userId}, ${companyId}, ${new Date(start)}, ${new Date(end)}) AS seconds`,
    );
    const rows = result as unknown as { seconds: number }[];
    expect(Number(rows[0]!.seconds)).toBe(expected);
  },
);

// Bug 2026-12-17: timers left running overnight showed "Registrado 0h00" today in Eu, and today's
// hours under the day they were started, until somebody paused them.
test('a timer left running overnight counts on each day it ran, as pausing it would save', async () => {
  at('2026-12-02T18:30:00Z'); // Wednesday 15:30: an hour left of the shift.
  await call('POST', `/tasks/${number}/timer/start`);
  at('2026-12-03T13:00:00Z'); // Thursday 10:00: two hours into it.
  const listed = async (from: string, to: string) => {
    const { items } = await call('GET', `/time-entries?from=${from}&to=${to}`);
    return items
      .filter((entry: { taskNumber: number }) => entry.taskNumber === number)
      .map((entry: Record<string, unknown>) => ({
        workedOn: entry.workedOn,
        startedAt: entry.startedAt,
        endedAt: entry.endedAt,
        durationSeconds: entry.durationSeconds,
      }));
  };
  const wednesday = {
    workedOn: '2026-12-02',
    startedAt: '2026-12-02T18:30:00.000Z',
    endedAt: '2026-12-03T03:00:00.000Z',
    durationSeconds: 3600,
  };
  const thursday = {
    workedOn: '2026-12-03',
    startedAt: '2026-12-03T03:00:00.000Z',
    endedAt: null,
    durationSeconds: 7200,
  };

  // Newest day first; a day alone, the one it was started on or not, has only its own part.
  expect(await listed('2026-12-01', '2026-12-03')).toEqual([thursday, wednesday]);
  expect(await listed('2026-12-03', '2026-12-03')).toEqual([thursday]);
  expect(await listed('2026-12-02', '2026-12-02')).toEqual([wednesday]);
  expect(await listed('2026-12-01', '2026-12-01')).toEqual([]);
  // What ticks from here on is today's part, not the whole.
  const { items } = await call('GET', '/time-entries?from=2026-12-02&to=2026-12-03');
  const ofTheTask = items.filter((entry: { taskNumber: number }) => entry.taskNumber === number);
  expect(ofTheTask.map((entry: { runningTime?: object }) => entry.runningTime)).toEqual([
    expect.objectContaining({ seconds: 7200, countingUntil: '2026-12-03T15:00:00.000Z' }),
    undefined,
  ]);

  await call('POST', `/tasks/${number}/timer/pause`);
  expect(await listed('2026-12-01', '2026-12-03')).toEqual([
    { ...thursday, endedAt: '2026-12-03T13:00:00.000Z' },
    wednesday,
  ]);
});
