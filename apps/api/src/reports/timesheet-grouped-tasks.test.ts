// "Agrupar tarefas" in Timesheet Por Cliente (owner, 2026-12-11): "instead of listing the same
// task N times, we list it once and sum up the hours, the default is off". Synthetic data only.
// report-totals-match-entries.test.ts compares grouped and ungrouped lines on a larger company.
import { boardMembers, permissionProfileGrants, teamMembers, timeEntries, users } from '@rr/db';
import { IMPORTED_TIMER_NOTE, newId } from '@rr/shared';
import ExcelJS from 'exceljs';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';
import { pdfPageTexts } from '../test/pdf-text.js';

const WEEK = { from: '2026-11-23', to: '2026-11-27' };

let t: TestApp;
let admin: TestUser;
let bruno: TestUser;
let manager: TestUser;
let adminCookie: string;
let managerCookie: string;
let projectId: string;
let boardId: string;
let sharedTask: { id: string; number: number };
let soloTask: { id: string; number: number };

type Row = (string | number | null)[];
type Timesheet = {
  rows: Row[];
  columns: string[];
  totalRows: number;
  totalSeconds: number;
  page: number;
  filterLabels: string[];
};

function post(path: string, payload: object, cookie = adminCookie) {
  return t.app.inject({ method: 'POST', url: `/api/v1${path}`, headers: { cookie }, payload });
}

async function made(path: string, payload: object) {
  const response = await post(path, payload);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json();
}

async function timesheet(payload: object, cookie = adminCookie): Promise<Timesheet> {
  const response = await post('/reports/timesheet', { ...WEEK, ...payload }, cookie);
  expect(response.statusCode, response.body).toBe(200);
  return response.json();
}

/** The row of a task, its cells by column header. */
function lineOf(report: Timesheet, task: { number: number }) {
  const rows = report.rows.filter((row) => row[9] === task.number);
  expect(rows).toHaveLength(1);
  return Object.fromEntries(report.columns.map((column, index) => [column, rows[0]![index]]));
}

async function addTime(
  taskId: string,
  userId: string,
  workedOn: string,
  durationSeconds: number,
  extra: Partial<typeof timeEntries.$inferInsert> = {},
) {
  const id = newId();
  await t.db.insert(timeEntries).values({
    id,
    companyId: admin.companyId,
    taskId,
    userId,
    workedOn,
    durationSeconds,
    source: 'manual',
    ...extra,
  });
  return id;
}

/** A finished timer stretch that starts at noon UTC. */
const timerOf = (workedOn: string) => ({
  source: 'timer' as const,
  startedAt: new Date(`${workedOn}T12:00:00Z`),
  endedAt: new Date(`${workedOn}T14:00:00Z`),
});

beforeAll(async () => {
  t = await buildTestApp();
  // Friday 4 December 2026, 15:00 in São Paulo.
  t.clock.advance(Date.parse('2026-12-04T18:00:00Z') - t.clock.now().getTime());
  admin = (await seedCompany(t.db)).admin;
  await t.db.update(users).set({ name: 'Ana Souza' }).where(eq(users.id, admin.id));
  bruno = await createTestUser(t.db, admin, { name: 'Bruno Lima' });
  manager = await createTestUser(t.db, admin, { role: 'manager', name: 'Carla Dias' });
  adminCookie = await loginAs(t.app, admin);
  managerCookie = await loginAs(t.app, manager);

  const clientId = (await made('/clients', { name: 'Cliente agrupado' })).id;
  projectId = (await made('/projects', { name: 'Projeto agrupado', clientId })).id;
  boardId = (await made('/boards', { name: 'Quadro agrupado' })).id;
  sharedTask = await made('/tasks', { boardId, projectId, title: 'Tarefa de várias pessoas' });
  soloTask = await made('/tasks', { boardId, projectId, title: 'Tarefa de uma pessoa' });
  const teamA = (await made('/teams', { name: 'Equipe Azul' })).id;
  const teamB = (await made('/teams', { name: 'Equipe Verde' })).id;
  await t.db.insert(teamMembers).values([
    { companyId: admin.companyId, userId: admin.id, teamId: teamB },
    { companyId: admin.companyId, userId: bruno.id, teamId: teamA },
  ]);

  const doing = (await made(`/boards/${boardId}/stages`, { name: 'Fazendo' })).id;
  const review = (await made(`/boards/${boardId}/stages`, { name: 'Em revisão' })).id;
  await addTime(sharedTask.id, bruno.id, '2026-11-23', 3600, { stageId: review });
  await addTime(sharedTask.id, admin.id, '2026-11-25', 7200, {
    stageId: doing,
    ...timerOf('2026-11-25'),
  });
  await addTime(sharedTask.id, admin.id, '2026-11-27', -1800, { stageId: doing });
  // The days around the period are not counted.
  await addTime(sharedTask.id, admin.id, '2026-11-22', 100);
  await addTime(sharedTask.id, admin.id, '2026-11-28', 100);

  await addTime(soloTask.id, admin.id, '2026-11-24', 600, timerOf('2026-11-24'));
  await addTime(soloTask.id, admin.id, '2026-11-24', 900, {
    source: 'imported',
    note: IMPORTED_TIMER_NOTE,
  });
}, 120_000);
afterAll(async () => t?.close());

test('lists one line per time entry unless asked to group', async () => {
  const byDefault = await timesheet({});

  expect(byDefault.totalRows).toBe(5);
  expect(byDefault.rows).toHaveLength(5);
  expect(byDefault.filterLabels).not.toContain('Tarefas agrupadas');
  expect((await timesheet({ groupTasks: false })).rows).toEqual(byDefault.rows);
});

test('lists each task once with its hours summed, and the same grand total', async () => {
  const ungrouped = await timesheet({});
  const grouped = await timesheet({ groupTasks: true });

  expect(grouped.columns).toEqual(ungrouped.columns);
  expect(grouped.rows.map((row) => row[9])).toEqual([sharedTask.number, soloTask.number]);
  expect(grouped.totalRows).toBe(2);
  expect(grouped.totalSeconds).toBe(3600 + 7200 - 1800 + 600 + 900);
  expect(grouped.totalSeconds).toBe(ungrouped.totalSeconds);
  expect(grouped.filterLabels).toContain('Tarefas agrupadas');
});

test('a task worked by several people on several days names them all, never just one', async () => {
  const line = lineOf(await timesheet({ groupTasks: true }), sharedTask);

  expect(line).toMatchObject({
    Quadro: 'Quadro agrupado',
    Cliente: 'Cliente agrupado',
    Projeto: 'Projeto agrupado',
    'Título da tarefa': 'Tarefa de várias pessoas',
    Equipe: 'Equipe Azul, Equipe Verde',
    Usuário: 'Ana Souza, Bruno Lima',
    Data: '23/11/2026 a 27/11/2026',
    'Total de horas': 2.5,
    'Horas registradas automaticamente?': 'Parcialmente',
    Etapa: 'Em revisão, Fazendo',
  });
});

test('a task worked by one person on one day keeps the plain values', async () => {
  const line = lineOf(await timesheet({ groupTasks: true }), soloTask);

  expect(line).toMatchObject({
    Equipe: 'Equipe Verde',
    Usuário: 'Ana Souza',
    Data: '2026-11-24',
    // Runrun.it's timer counts as automatic too (isAutomaticImport).
    'Horas registradas automaticamente?': 'Sim',
    Etapa: '',
  });
});

test('counts the first and the last day of the period, and nothing outside it', async () => {
  const firstDay = { from: '2026-11-23', to: '2026-11-23', groupTasks: true };
  const lastDay = { from: '2026-11-27', to: '2026-11-27', groupTasks: true };

  expect((await timesheet(firstDay)).rows.map((row) => row[13])).toEqual([1]);
  const last = lineOf(await timesheet(lastDay), sharedTask);
  expect(last).toMatchObject({ Data: '2026-11-27', Usuário: 'Ana Souza', 'Total de horas': -0.5 });
});

test('applies the filters before summing', async () => {
  const report = await timesheet({ groupTasks: true, userId: bruno.id });

  expect(report.totalSeconds).toBe(3600);
  expect(lineOf(report, sharedTask)).toMatchObject({ Usuário: 'Bruno Lima', 'Total de horas': 1 });
});

test('a timer still running adds the hours of each day it ran to its task', async () => {
  const timerId = await addTime(soloTask.id, bruno.id, '2026-12-03', 0, {
    source: 'timer',
    startedAt: new Date('2026-12-03T20:00:00Z'),
  });
  try {
    const days = { from: '2026-12-02', to: '2026-12-04' };
    const ungrouped = await timesheet(days);
    expect(ungrouped.totalRows).toBe(2);
    const grouped = await timesheet({ ...days, groupTasks: true });

    expect(grouped.totalSeconds).toBe(ungrouped.totalSeconds);
    expect(lineOf(grouped, soloTask)).toMatchObject({
      Data: '03/12/2026 a 04/12/2026',
      'Total de horas': ungrouped.totalSeconds / 3600,
      'Horas registradas automaticamente?': 'Sim',
    });
  } finally {
    await t.db.delete(timeEntries).where(eq(timeEntries.id, timerId));
  }
});

test('pages the tasks, and every page keeps the totals of the whole period', async () => {
  for (let index = 0; index < 60; index += 1) {
    const task = await made('/tasks', { boardId, projectId, title: `Tarefa paginada ${index}` });
    // Two entries each: grouping one page of entries would split tasks between pages.
    await addTime(task.id, admin.id, '2026-11-02', 60);
    await addTime(task.id, bruno.id, '2026-11-03', 60 + index);
  }
  const period = { from: '2026-11-02', to: '2026-11-03', groupTasks: true };
  const first = await timesheet({ ...period, page: 1 });
  const second = await timesheet({ ...period, page: 2 });
  const pastTheEnd = await timesheet({ ...period, page: 999 });

  const totals = { totalRows: 60, totalSeconds: 60 * 120 + (59 * 60) / 2 };
  expect(first).toMatchObject({ page: 1, ...totals });
  expect(second).toMatchObject({ page: 2, ...totals });
  expect(first.rows).toHaveLength(50);
  expect(second.rows).toHaveLength(10);
  expect(pastTheEnd.page).toBe(2);
  expect(pastTheEnd.rows).toEqual(second.rows);
  expect(new Set([...first.rows, ...second.rows].map((row) => row[9])).size).toBe(60);
});

async function exported(payload: object, cookie = adminCookie) {
  const response = await post('/reports/timesheet/export', { ...WEEK, ...payload }, cookie);
  expect(response.statusCode, response.body).toBe(200);
  return response.rawPayload;
}

async function workbookOf(payload: object) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await exported({ ...payload, format: 'xlsx' })) as never);
  return workbook;
}

test('the Excel download lists the same grouped lines and says so on its cover', async () => {
  const workbook = await workbookOf({ groupTasks: true, period: 'custom' });

  const sheet = workbook.getWorksheet('Timesheet Por Cliente')!;
  expect(sheet.rowCount).toBe(3);
  expect(['G2', 'J2', 'M2', 'N2'].map((cell) => sheet.getCell(cell).value)).toEqual([
    'Ana Souza, Bruno Lima',
    sharedTask.number,
    '23/11/2026 a 27/11/2026',
    2.5,
  ]);
  // A single day stays a real date.
  expect(sheet.getCell('M3').value).toEqual(new Date('2026-11-24T00:00:00Z'));
  const cover = workbook.getWorksheet('Filtro aplicado')!;
  expect([14, 15].map((row) => cover.getCell(`B${row}`).value)).toEqual([
    'Tarefas agrupadas',
    'Personalizado',
  ]);
});

test('the Excel download lists every entry when grouping is off', async () => {
  const sheet = (await workbookOf({})).getWorksheet('Timesheet Por Cliente')!;

  expect(sheet.rowCount).toBe(6);
});

test('the PDF download lists the same grouped lines', async () => {
  // Every line starts with its board, so the board's name counts them.
  const linesOf = (text: string[]) => text.filter((each) => each === 'Quadro agrupado').length;
  const grouped = pdfPageTexts(await exported({ groupTasks: true, format: 'pdf' })).flat();
  const ungrouped = pdfPageTexts(await exported({ format: 'pdf' })).flat();

  expect(grouped).toContain('Tarefas agrupadas');
  expect(linesOf(grouped)).toBe(2);
  expect(grouped).toContain('2,5');
  expect(linesOf(ungrouped)).toBe(5);
  expect(ungrouped).not.toContain('Tarefas agrupadas');
});

test('the PDF writes the hours as asked: decimal, or in hours, minutes and seconds', async () => {
  const written = async (choice: object) =>
    pdfPageTexts(await exported({ groupTasks: true, format: 'pdf', ...choice })).flat();

  expect(await written({})).toContain('2,5');
  const formatted = await written({ formatHours: true });
  expect(formatted).toContain('2h 30m 00s');
  expect(formatted).not.toContain('2,5');
});

test('the Excel download keeps the hours as numbers either way, so they can be summed', async () => {
  const totalOf = async (choice: object) =>
    (await workbookOf({ groupTasks: true, ...choice }))
      .getWorksheet('Timesheet Por Cliente')!
      .getColumn(14)
      .values.filter((value) => typeof value === 'number');

  expect(await totalOf({ formatHours: true })).toEqual(await totalOf({}));
  expect(await totalOf({ formatHours: true })).toContain(2.5);
});

test('with Ver horas de outros at "sua equipe", only the hours of one’s team are summed and named', async () => {
  // Davi shares Equipe Azul with Bruno, and no team with Ana.
  const davi = await createTestUser(t.db, admin, { role: 'manager', name: 'Davi Rocha' });
  const { companyId } = admin;
  const [brunosTeam] = await t.db
    .select({ id: teamMembers.teamId })
    .from(teamMembers)
    .where(eq(teamMembers.userId, bruno.id));
  await t.db.insert(teamMembers).values({ companyId, userId: davi.id, teamId: brunosTeam!.id });
  await t.db.insert(boardMembers).values({ boardId, userId: davi.id, companyId });
  const daviCookie = await loginAs(t.app, davi);
  const [row] = await t.db.select().from(users).where(eq(users.id, davi.id));
  const setReach = (reach: 'team' | 'all') =>
    t.db
      .update(permissionProfileGrants)
      .set({ reach })
      .where(
        and(
          eq(permissionProfileGrants.profileId, row!.profileId),
          eq(permissionProfileGrants.permissionKey, 'time.see_others'),
        ),
      );
  const anasTimer = await addTime(soloTask.id, admin.id, '2026-12-03', 0, {
    source: 'timer',
    startedAt: new Date('2026-12-03T20:00:00Z'),
  });
  await setReach('team');
  try {
    const report = await timesheet({ groupTasks: true }, daviCookie);

    expect(report).toMatchObject({ totalRows: 1, totalSeconds: 3600 });
    expect(lineOf(report, sharedTask)).toMatchObject({
      Usuário: 'Bruno Lima',
      Equipe: 'Equipe Azul',
      Data: '2026-11-23',
      'Total de horas': 1,
      Etapa: 'Em revisão',
    });
    const now = { from: '2026-12-02', to: '2026-12-04', groupTasks: true };
    expect(await timesheet(now, daviCookie)).toMatchObject({ totalRows: 0, totalSeconds: 0 });
    const text = pdfPageTexts(
      await exported({ groupTasks: true, format: 'pdf' }, daviCookie),
    ).flat();
    expect(text).toContain('Bruno Lima');
    expect(text.join(' ')).not.toContain('Ana Souza');

    await setReach('all');
    expect((await timesheet({ groupTasks: true }, daviCookie)).totalSeconds).toBe(
      3600 + 7200 - 1800 + 600 + 900,
    );
  } finally {
    await setReach('all');
    await t.db.delete(timeEntries).where(eq(timeEntries.id, anasTimer));
  }
});

test('hours of tasks and people the reader may not see stay out of the sums', async () => {
  const grouped = { groupTasks: true };
  // The manager is not on the board yet.
  expect(await timesheet(grouped, managerCookie)).toMatchObject({ totalSeconds: 0, rows: [] });

  await t.db
    .insert(boardMembers)
    .values({ boardId, userId: manager.id, companyId: admin.companyId });
  await addTime(sharedTask.id, manager.id, '2026-11-26', 300);
  const everyone = lineOf(await timesheet(grouped, managerCookie), sharedTask);
  expect(everyone['Usuário']).toBe('Ana Souza, Bruno Lima, Carla Dias');

  // Without the permission to see other people's time, only the manager's own is summed.
  const [row] = await t.db.select().from(users).where(eq(users.id, manager.id));
  await t.db
    .delete(permissionProfileGrants)
    .where(
      and(
        eq(permissionProfileGrants.profileId, row!.profileId),
        eq(permissionProfileGrants.permissionKey, 'time.see_others'),
      ),
    );
  const own = await timesheet(grouped, managerCookie);
  expect(own.totalSeconds).toBe(300);
  expect(lineOf(own, sharedTask)).toMatchObject({
    Usuário: 'Carla Dias',
    Data: '2026-11-26',
    'Total de horas': 300 / 3600,
  });
  const text = pdfPageTexts(await exported({ ...grouped, format: 'pdf' }, managerCookie)).flat();
  expect(text).toContain('Carla Dias');
  expect(text.join(' ')).not.toContain('Bruno Lima');
});

test('Horas por projeto has no such option', async () => {
  expect((await post('/reports/hours', { ...WEEK, groupTasks: true })).statusCode).toBe(400);
});
