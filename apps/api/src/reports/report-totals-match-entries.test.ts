// The hours report and the on-screen timesheet sum and page in PostgreSQL (hours-data.ts,
// timesheet-data.ts); the timesheet exports still read every entry (time-data.ts). On a mixed
// company (several clients and projects, tasks without a project, hidden boards, tags, teams, main tasks, negative
// corrections, entries outside the period and running timers) the screens must show exactly what
// the full list of entries gives, for every viewpoint and filter.
import { boardMembers, clients, tags, taskTags, tasks, teamMembers, timeEntries } from '@rr/db';
import { newId, type ReportFilters } from '@rr/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { userActor } from '../commands/users.js';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';
import { hoursReport } from './hours-report.js';
import { reportTimeData } from './time-data.js';
import { timesheetRows } from './timesheet-table.js';

const PERIOD = { from: '2026-11-01', to: '2026-11-30', tagIds: [] } as ReportFilters;

let t: TestApp;
let admin: TestUser;
let manager: TestUser;
const cookies = new Map<TestUser, string>();
const ids = { alfa: '', beta: '', tag: '', team: '' };

async function post(who: TestUser, path: string, payload: object) {
  const response = await t.app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie: cookies.get(who)! },
    payload,
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json();
}

async function addEntries(
  rows: { taskId: string; userId: string; workedOn: string; seconds: number }[],
) {
  await t.db.insert(timeEntries).values(
    rows.map((row) => ({
      id: newId(),
      companyId: admin.companyId,
      taskId: row.taskId,
      userId: row.userId,
      source: 'manual' as const,
      workedOn: row.workedOn,
      durationSeconds: row.seconds,
    })),
  );
}

beforeAll(async () => {
  t = await buildTestApp();
  // Sunday 30 November 2026, 15:00 in São Paulo: timers below are still running.
  t.clock.advance(Date.parse('2026-11-30T18:00:00Z') - t.clock.now().getTime());
  const company = await seedCompany(t.db);
  admin = company.admin;
  const member = company.member;
  manager = await createTestUser(t.db, admin, { role: 'manager', name: 'Zélia Gerente' });
  const sameNameOtherCase = await createTestUser(t.db, admin, { name: 'ana admin' });
  cookies.set(admin, await loginAs(t.app, admin));
  cookies.set(manager, await loginAs(t.app, manager));

  ids.alfa = (await post(admin, '/clients', { name: 'alfa' })).id;
  ids.beta = (await post(admin, '/clients', { name: 'Beta' })).id;
  await t.db.update(clients).set({ code: 'BET' }).where(eq(clients.id, ids.beta));
  const alfaProject = (await post(admin, '/projects', { name: 'Site', clientId: ids.alfa })).id;
  const betaProject = (await post(admin, '/projects', { name: 'App', clientId: ids.beta })).id;
  const secondAlfaProject = (await post(admin, '/projects', { name: 'Apoio', clientId: ids.alfa }))
    .id;
  const shared = (await post(admin, '/boards', { name: 'Compartilhado' })).id;
  const hidden = (await post(admin, '/boards', { name: 'Oculto' })).id;
  await t.db
    .insert(boardMembers)
    .values({ boardId: shared, userId: manager.id, companyId: admin.companyId });

  const task = async (boardId: string, projectId: string) =>
    (await post(admin, '/tasks', { boardId, projectId, title: `Tarefa ${newId()}` })).id as string;
  // Stands for older data or an import, which may have no project: the app itself makes every
  // task in a project (owner decision 2026-12-04), so the project is taken off in the database.
  const taskWithoutProject = async (boardId: string) => {
    const taskId = await task(boardId, alfaProject);
    await t.db.update(tasks).set({ projectId: null }).where(eq(tasks.id, taskId));
    return taskId;
  };
  const mainTask = await task(shared, alfaProject);
  const taskIds = [
    mainTask,
    await task(shared, betaProject),
    await task(shared, secondAlfaProject),
    await taskWithoutProject(shared),
    await task(hidden, alfaProject),
    await task(hidden, betaProject),
  ];
  await t.db.update(tasks).set({ mainTaskId: mainTask }).where(eq(tasks.id, taskIds[1]!));

  ids.tag = newId();
  await t.db
    .insert(tags)
    .values({ id: ids.tag, companyId: admin.companyId, name: 'Urgente cliente' });
  await t.db.insert(taskTags).values([
    { taskId: taskIds[0]!, tagId: ids.tag },
    { taskId: taskIds[4]!, tagId: ids.tag },
  ]);
  ids.team = (await post(admin, '/teams', { name: 'Equipe A' })).id;
  await t.db.insert(teamMembers).values([
    { companyId: admin.companyId, userId: member.id, teamId: ids.team },
    { companyId: admin.companyId, userId: manager.id, teamId: ids.team },
  ]);

  // 6 tasks × 4 people × 7 days, some negative, plus entries just outside the period.
  const people = [admin, member, manager, sameNameOtherCase];
  const entries = [];
  for (const [taskIndex, taskId] of taskIds.entries())
    for (const [personIndex, person] of people.entries())
      for (const day of [
        '2026-10-31',
        '2026-11-01',
        '2026-11-09',
        '2026-11-17',
        '2026-11-28',
        '2026-11-30',
        '2026-12-01',
      ])
        entries.push({
          taskId,
          userId: person.id,
          workedOn: day,
          seconds: (taskIndex + 1) * 600 * (personIndex % 2 === 0 ? 1 : -1) + Number(day.slice(8)),
        });
  await addEntries(entries);

  // A timer running since before the period and one started in it.
  await t.db.insert(timeEntries).values([
    {
      id: newId(),
      companyId: admin.companyId,
      taskId: taskIds[0]!,
      userId: member.id,
      source: 'timer',
      startedAt: new Date('2026-10-30T12:00:00Z'),
      workedOn: '2026-10-30',
      durationSeconds: 0,
    },
    {
      id: newId(),
      companyId: admin.companyId,
      taskId: taskIds[2]!,
      userId: manager.id,
      source: 'timer',
      startedAt: new Date('2026-11-26T13:00:00Z'),
      workedOn: '2026-11-26',
      durationSeconds: 0,
    },
  ]);
}, 120_000);
afterAll(async () => t?.close());

/** What the screens must show, computed from every entry the exports read. */
async function fromEveryEntry(who: TestUser, filters: ReportFilters) {
  const data = await reportTimeData(t.db, userActor(who), filters, t.clock.now());
  const lines = timesheetRows(data).map((line) =>
    line.map((value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value)),
  );
  return { hours: JSON.parse(JSON.stringify(hoursReport(data))), lines, data };
}

/** Every line of the on-screen timesheet, page after page. */
async function everyTimesheetLine(
  who: TestUser,
  filters: ReportFilters & { groupTasks?: boolean },
) {
  const lines: unknown[][] = [];
  let totals = { totalRows: -1, totalSeconds: -1 };
  for (let page = 1; ; page += 1) {
    const report = await post(who, '/reports/timesheet', { ...filters, page });
    totals = { totalRows: report.totalRows, totalSeconds: report.totalSeconds };
    if (report.page < page) break;
    lines.push(...report.rows);
  }
  return { lines, ...totals };
}

const viewpoints: [string, () => TestUser, () => Partial<ReportFilters>][] = [
  ['an administrator, no filters', () => admin, () => ({})],
  ['an administrator, one client', () => admin, () => ({ clientId: ids.alfa })],
  ['an administrator, one tag', () => admin, () => ({ tagIds: [ids.tag] })],
  ['an administrator, one team', () => admin, () => ({ teamId: ids.team })],
  ['a manager who sees one board', () => manager, () => ({})],
];

test.each(viewpoints)(
  'the hours report sums the same entries the export lists: %s',
  async (_, who, extra) => {
    const filters = { ...PERIOD, ...extra() };
    const expected = await fromEveryEntry(who(), filters);
    expect(expected.data.rows.length).toBeGreaterThan(0);
    expect(await post(who(), '/reports/hours', filters)).toEqual(expected.hours);
  },
);

test.each(viewpoints)(
  'the timesheet pages hold the lines the export lists, in its order: %s',
  async (_, who, extra) => {
    const filters = { ...PERIOD, ...extra() };
    const expected = await fromEveryEntry(who(), filters);
    const shown = await everyTimesheetLine(who(), filters);
    expect(shown.lines).toEqual(expected.lines);
    expect(shown.totalRows).toBe(expected.lines.length);
    expect(shown.totalSeconds).toBe(expected.data.rows.reduce((sum, row) => sum + row.seconds, 0));
  },
);

/** Where each varying column of a timesheet line is. */
const PEOPLE = 6;
const TASK_NUMBER = 9;
const DAY = 12;
const HOURS = 13;
const AUTOMATICALLY = 14;

/** The task's lines as one, worked out by hand from what "Agrupar tarefas" promises. */
function groupedByHand(lines: unknown[][]): Record<string, unknown> {
  const distinct = (column: number) => [...new Set(lines.map((line) => line[column] as string))];
  const days = distinct(DAY).sort();
  const brazilian = (day: string) => day.split('-').reverse().join('/');
  const automatically = distinct(AUTOMATICALLY);
  return {
    people: distinct(PEOPLE).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    day: days.length === 1 ? days[0] : `${brazilian(days[0]!)} a ${brazilian(days.at(-1)!)}`,
    seconds: lines.reduce((sum, line) => sum + Math.round((line[HOURS] as number) * 3600), 0),
    automatically: automatically.length === 1 ? automatically[0] : 'Parcialmente',
  };
}

test.each(viewpoints)(
  'with Agrupar tarefas, the pages hold the same lines summed per task: %s',
  async (_, who, extra) => {
    const filters = { ...PERIOD, ...extra() };
    const { lines } = await fromEveryEntry(who(), filters);
    const ungrouped = await everyTimesheetLine(who(), filters);
    const grouped = await everyTimesheetLine(who(), { ...filters, groupTasks: true });

    const taskNumbers = [...new Set(lines.map((line) => line[TASK_NUMBER]))];
    expect(grouped.totalSeconds).toBe(ungrouped.totalSeconds);
    expect(grouped.totalRows).toBe(taskNumbers.length);
    expect(grouped.lines).toHaveLength(taskNumbers.length);
    for (const line of grouped.lines) {
      const linesOfTask = lines.filter((each) => each[TASK_NUMBER] === line[TASK_NUMBER]);
      expect({
        people: (line[PEOPLE] as string).split(', '),
        day: line[DAY],
        seconds: Math.round((line[HOURS] as number) * 3600),
        automatically: line[AUTOMATICALLY],
      }).toEqual(groupedByHand(linesOfTask));
      // Board, client, project, type, main task, task, urgency, tags and client code are the task's.
      for (const column of [0, 1, 2, 3, 7, 8, 9, 10, 11, 16, 17])
        expect(line[column]).toEqual(linesOfTask[0]![column]);
    }
    // Clients and projects come in the order of the ungrouped lines, then task numbers.
    const placeOf = (line: unknown[]) =>
      lines.findIndex((each) => each[1] === line[1] && each[2] === line[2]);
    expect(grouped.lines).toEqual(
      [...grouped.lines].sort(
        (a, b) =>
          placeOf(a) - placeOf(b) || (a[TASK_NUMBER] as number) - (b[TASK_NUMBER] as number),
      ),
    );
  },
);
