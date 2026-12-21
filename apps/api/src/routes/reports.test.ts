// Report contracts: the real filters, signed corrections, visibility and typed spreadsheet cells.
import ExcelJS from 'exceljs';
import {
  boardMembers,
  clients,
  permissionProfileGrants,
  tags,
  taskTags,
  teamMembers,
  timeEntries,
  users,
  userTimeOff,
  timeDayJustifications,
  userWorkSchedules,
} from '@rr/db';
import { eq } from 'drizzle-orm';
import { newId } from '@rr/shared';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  buildTestApp,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';
import { pdfPageTexts } from '../test/pdf-text.js';

let test: TestApp;
let cookie: string;
let memberCookie: string;
let projectId: string;
let clientId: string;
let boardId: string;
let userId: string;
let taskId: string;
let companyId: string;
let managerCookie: string;
let managerId: string;
const filters = () => ({ from: '2026-11-23', to: '2026-11-24', clientId, projectId });

async function made(path: string, payload: object) {
  const response = await test.app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie },
    payload,
  });
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json();
}

beforeAll(async () => {
  test = await buildTestApp();
  const { admin } = await seedCompany(test.db);
  userId = admin.id;
  companyId = admin.companyId;
  const manager = await createTestUser(test.db, admin, { role: 'manager' });
  managerId = manager.id;
  managerCookie = await loginAs(test.app, manager);
  cookie = await loginAs(test.app, admin);
  memberCookie = await loginAs(test.app, await createTestUser(test.db, admin, { role: 'member' }));
  const client = await made('/clients', { name: 'Cliente relatório' });
  clientId = client.id;
  await test.db.update(clients).set({ code: 'ACME' }).where(eq(clients.id, clientId));
  projectId = (await made('/projects', { name: 'Projeto relatório', clientId })).id;
  const board = await made('/boards', { name: 'Quadro relatório' });
  boardId = board.id;
  const task = await made('/tasks', { boardId, projectId, title: '=HYPERLINK("unsafe")' });
  taskId = task.id;
  for (const [workedOn, durationSeconds] of [
    ['2026-11-23', 7200],
    ['2026-11-24', -1800],
    ['2026-11-25', 9999],
  ] as const) {
    await test.db.insert(timeEntries).values({
      id: newId(),
      companyId: admin.companyId,
      taskId: task.id,
      userId,
      source: 'manual',
      workedOn,
      durationSeconds,
    });
  }
  await test.db.insert(userWorkSchedules).values({ userId, weekday: 'monday', workMinutes: 240 });
  await test.db
    .insert(userTimeOff)
    .values({ id: newId(), userId, startsOn: '2026-11-24', endsOn: '2026-11-24' });
  await test.db.insert(timeDayJustifications).values({
    companyId,
    userId,
    workedOn: '2026-11-24',
    reason: 'Médico',
    details: 'Consulta pela manhã',
  });
});
afterAll(async () => {
  await test?.close();
});

it('groups signed seconds by client, person and project and uses schedules minus time off', async () => {
  const response = await test.app.inject({
    method: 'POST',
    url: '/api/v1/reports/hours',
    headers: { cookie },
    payload: filters(),
  });
  expect(response.statusCode, response.body).toBe(200);
  const report = response.json();
  expect(report.totalSeconds).toBe(5400);
  expect(report.clients).toEqual([expect.objectContaining({ id: clientId, seconds: 5400 })]);
  expect(report.people).toEqual([
    expect.objectContaining({
      id: userId,
      seconds: 5400,
      usefulSeconds: 14400,
      // Tuesday 24 is time off: Férias, not hours missing (owner, 2026-12-10).
      timeOffDays: 1,
      clients: [
        expect.objectContaining({
          seconds: 5400,
          projects: [expect.objectContaining({ id: projectId, seconds: 5400 })],
        }),
      ],
    }),
  ]);
});

it('applies board and user filters without turning an empty selection into all data', async () => {
  for (const extra of [
    { boardId: newId() },
    { userId: newId() },
    { teamId: newId() },
    { tagIds: [newId()] },
  ]) {
    const response = await test.app.inject({
      method: 'POST',
      url: '/api/v1/reports/hours',
      headers: { cookie },
      payload: { ...filters(), ...extra },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().totalSeconds).toBe(0);
  }
});

it('requires company-report permission and validates the period after authentication', async () => {
  const request = { method: 'POST' as const, url: '/api/v1/reports/hours', payload: filters() };
  expect((await test.app.inject(request)).statusCode).toBe(401);
  expect(
    (await test.app.inject({ ...request, headers: { cookie: memberCookie } })).statusCode,
  ).toBe(403);
  expect(
    (
      await test.app.inject({
        ...request,
        headers: { cookie },
        payload: { ...filters(), to: '2026-11-01' },
      })
    ).statusCode,
  ).toBe(400);
});

it('exports the reference workbook tabs and all 18 columns, preserving numeric hours and literal titles', async () => {
  const response = await test.app.inject({
    method: 'POST',
    url: '/api/v1/reports/timesheet/export',
    headers: { cookie },
    payload: { ...filters(), format: 'xlsx' },
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['content-disposition']).toContain('.xlsx');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(response.rawPayload as never);
  expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
    'Filtro aplicado',
    'Timesheet Por Cliente',
    'Justificativa',
  ]);
  const sheet = workbook.getWorksheet('Timesheet Por Cliente')!;
  expect(sheet.columnCount).toBe(18);
  expect(sheet.getCell('N1').value).toBe('Total de horas');
  expect(sheet.getCell('K2').value).toBe('=HYPERLINK("unsafe")');
  expect([sheet.getCell('N2').value, sheet.getCell('N3').value].sort()).toEqual([-0.5, 2]);
  expect(sheet.getCell('R2').value).toBe('ACME');
  expect(sheet.getCell('M2').value).toBeInstanceOf(Date);
  expect(workbook.getWorksheet('Justificativa')!.getCell('C2').value).toBe(
    'Médico: Consulta pela manhã',
  );
});

it('exports a real PDF with a download filename', async () => {
  const response = await test.app.inject({
    method: 'POST',
    url: '/api/v1/reports/timesheet/export',
    headers: { cookie },
    payload: { ...filters(), format: 'pdf' },
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['content-type']).toContain('application/pdf');
  expect(response.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
});

it('combines all selected tags and never multiplies time for multiple team memberships', async () => {
  const firstTag = newId();
  const secondTag = newId();
  await test.db.insert(tags).values([
    { id: firstTag, companyId, name: 'Relatório A' },
    { id: secondTag, companyId, name: 'Relatório B' },
  ]);
  await test.db.insert(taskTags).values([
    { taskId, tagId: firstTag },
    { taskId, tagId: secondTag },
  ]);
  const teamA = await made('/teams', { name: 'Equipe relatório A' });
  const teamB = await made('/teams', { name: 'Equipe relatório B' });
  await test.db.insert(teamMembers).values([
    { companyId, userId, teamId: teamA.id },
    { companyId, userId, teamId: teamB.id },
  ]);
  for (const extra of [
    { tagIds: [firstTag, secondTag] },
    { teamId: teamA.id },
    { userId, boardId },
  ]) {
    const response = await test.app.inject({
      method: 'POST',
      url: '/api/v1/reports/hours',
      headers: { cookie },
      payload: { ...filters(), ...extra },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().totalSeconds).toBe(5400);
  }
});

it('uses central board visibility for company reports and every export', async () => {
  const query = {
    method: 'POST' as const,
    url: '/api/v1/reports/hours',
    headers: { cookie: managerCookie },
    payload: filters(),
  };
  const hidden = await test.app.inject(query);
  expect(hidden.statusCode, hidden.body).toBe(200);
  expect(hidden.json().totalSeconds).toBe(0);
  await test.db.insert(boardMembers).values({ boardId, userId: managerId, companyId });
  const visible = await test.app.inject(query);
  expect(visible.json().totalSeconds).toBe(5400);
  const foreign = await seedCompany(test.db);
  const foreignCookie = await loginAs(test.app, foreign.admin);
  const response = await test.app.inject({ ...query, headers: { cookie: foreignCookie } });
  expect(response.json().totalSeconds).toBe(0);
});

it('splits a running timer at company midnight and clips the requested calendar day', async () => {
  const startedAt = new Date('2026-11-26T02:30:00Z'); // 23:30 on November 25 locally.
  const timerId = newId();
  await test.db.insert(timeEntries).values({
    id: timerId,
    companyId,
    userId,
    taskId,
    source: 'timer',
    startedAt,
    workedOn: '2026-11-25',
    durationSeconds: 0,
  });
  try {
    const response = await test.app.inject({
      method: 'POST',
      url: '/api/v1/reports/hours',
      headers: { cookie },
      payload: { from: '2026-11-25', to: '2026-11-25', projectId },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().totalSeconds).toBe(9999 + 1800);
  } finally {
    await test.db.delete(timeEntries).where(eq(timeEntries.id, timerId));
  }
});

it('does not let report permission bypass the permission to see other people’s time', async () => {
  const [manager] = await test.db.select().from(users).where(eq(users.id, managerId));
  await test.db
    .delete(permissionProfileGrants)
    .where(eq(permissionProfileGrants.profileId, manager!.profileId));
  await test.db
    .insert(permissionProfileGrants)
    .values({ companyId, profileId: manager!.profileId, permissionKey: 'reports.company' });
  const response = await test.app.inject({
    method: 'POST',
    url: '/api/v1/reports/hours',
    headers: { cookie: managerCookie },
    payload: filters(),
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json().totalSeconds).toBe(0);
});

it('consults the same 18 timesheet columns and justifications without creating a download', async () => {
  const response = await test.app.inject({
    method: 'POST',
    url: '/api/v1/reports/timesheet',
    headers: { cookie },
    payload: filters(),
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['content-disposition']).toBeUndefined();
  const report = response.json();
  expect(report.columns).toHaveLength(18);
  expect(report.rows).toHaveLength(2);
  expect(report.rows[0][10]).toBe('=HYPERLINK("unsafe")');
  expect(report.rows.map((row: unknown[]) => row[13]).sort()).toEqual([-0.5, 2]);
  expect(report.rows[0][12]).toMatch(/^2026-11-2[34]$/);
  expect(report.totalSeconds).toBe(5400);
  expect(report.justifications[0][2]).toBe('Médico: Consulta pela manhã');
  expect(report.totalJustifications).toBe(1);
  expect(
    (
      await test.app.inject({
        method: 'POST',
        url: '/api/v1/reports/timesheet',
        headers: { cookie: memberCookie },
        payload: filters(),
      })
    ).statusCode,
  ).toBe(403);
  const empty = await test.app.inject({
    method: 'POST',
    url: '/api/v1/reports/timesheet',
    headers: { cookie },
    payload: { ...filters(), tagIds: [newId()] },
  });
  expect(empty.json().rows).toEqual([]);
  expect(empty.json().totalSeconds).toBe(0);
});

it('pages the consultation without truncating totals or repeating detail rows', async () => {
  await test.db.insert(timeEntries).values(
    Array.from({ length: 60 }, (_, index) => ({
      id: newId(),
      companyId,
      userId,
      taskId,
      source: 'manual' as const,
      workedOn: '2026-11-28',
      durationSeconds: index + 1,
    })),
  );
  const responses = [];
  for (const page of [1, 2, 999]) {
    const response = await test.app.inject({
      method: 'POST',
      url: '/api/v1/reports/timesheet',
      headers: { cookie },
      payload: { ...filters(), from: '2026-11-28', to: '2026-11-28', page },
    });
    expect(response.statusCode, response.body).toBe(200);
    responses.push(response.json());
  }
  expect(responses[0]).toMatchObject({ page: 1, pageSize: 50, totalRows: 60, totalSeconds: 1830 });
  expect(responses[0].rows).toHaveLength(50);
  expect(responses[1].rows).toHaveLength(10);
  expect(responses[2]).toMatchObject({ page: 2, totalRows: 60, totalSeconds: 1830 });
  const durations = [...responses[0].rows, ...responses[1].rows].map((row: unknown[]) => row[13]);
  expect(new Set(durations).size).toBe(60);
});

it('pages justifications independently even when task filters return no time records', async () => {
  await test.db.insert(timeDayJustifications).values(
    Array.from({ length: 60 }, (_, index) => ({
      companyId,
      userId,
      workedOn: new Date(Date.UTC(2025, 0, index + 1)).toISOString().slice(0, 10),
      reason: 'Compromisso',
      details: `Justificativa ${index + 1}`,
    })),
  );
  const response = await test.app.inject({
    method: 'POST',
    url: '/api/v1/reports/timesheet',
    headers: { cookie },
    payload: { ...filters(), from: '2025-01-01', to: '2025-03-01', justificationPage: 2 },
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json()).toMatchObject({
    page: 1,
    totalRows: 0,
    totalSeconds: 0,
    justificationPage: 2,
    totalJustifications: 60,
  });
  expect(response.json().justifications).toHaveLength(10);
  expect(response.json().justifications[0][0]).toBe('2025-02-20');
});

it("lists a person's lines by task number before day, as the Runrun.it export does", async () => {
  const lowerTask = await made('/tasks', { boardId, projectId, title: 'Tarefa ordem A' });
  const higherTask = await made('/tasks', { boardId, projectId, title: 'Tarefa ordem B' });
  expect(lowerTask.number).toBeLessThan(higherTask.number);
  for (const [task, workedOn] of [
    [higherTask, '2026-12-01'],
    [lowerTask, '2026-12-02'],
  ] as const) {
    await test.db.insert(timeEntries).values({
      id: newId(),
      companyId,
      taskId: task.id,
      userId,
      source: 'manual',
      workedOn,
      durationSeconds: 600,
    });
  }
  const period = { ...filters(), from: '2026-12-01', to: '2026-12-02' };
  const consulted = await test.app.inject({
    method: 'POST',
    url: '/api/v1/reports/timesheet',
    headers: { cookie },
    payload: period,
  });
  expect(consulted.json().rows.map((row: unknown[]) => row[9])).toEqual([
    lowerTask.number,
    higherTask.number,
  ]);
  const exported = await test.app.inject({
    method: 'POST',
    url: '/api/v1/reports/timesheet/export',
    headers: { cookie },
    payload: { ...period, format: 'xlsx' },
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(exported.rawPayload as never);
  const sheet = workbook.getWorksheet('Timesheet Por Cliente')!;
  expect([sheet.getCell('J2').value, sheet.getCell('J3').value]).toEqual([
    lowerTask.number,
    higherTask.number,
  ]);
});

it('names the chosen period on the export cover, after the filters, as the Runrun.it export does', async () => {
  const coverLines = async (extra: object) => {
    const response = await test.app.inject({
      method: 'POST',
      url: '/api/v1/reports/timesheet/export',
      headers: { cookie },
      payload: { ...filters(), format: 'xlsx', ...extra },
    });
    expect(response.statusCode, response.body).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(response.rawPayload as never);
    const cover = workbook.getWorksheet('Filtro aplicado')!;
    return [9, 10, 11, 12, 13, 14].map((row) => cover.getCell(`B${row}`).value);
  };
  expect(await coverLines({ period: 'last30' })).toEqual([
    'Todos os quadros',
    'Cliente: Cliente relatório',
    'Projeto: Projeto relatório',
    'Todas as equipes',
    'Todos os usuários',
    'Últimos 30 dias',
  ]);
  expect((await coverLines({}))[5]).toBeNull();
});

it('exports Horas por projeto as Excel and PDF, with every filter label and the period', async () => {
  const exported = (format: 'xlsx' | 'pdf', headers = { cookie }) =>
    test.app.inject({
      method: 'POST',
      url: '/api/v1/reports/hours/export',
      headers,
      payload: { ...filters(), format, period: 'custom' },
    });
  const excel = await exported('xlsx');
  expect(excel.statusCode, excel.body).toBe(200);
  expect(excel.headers['content-disposition']).toBe(
    'attachment; filename="horas-por-projeto-2026-11-23-2026-11-24.xlsx"',
  );
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(excel.rawPayload as never);
  const cover = workbook.getWorksheet('Filtro aplicado')!;
  expect([9, 14].map((row) => cover.getCell(`B${row}`).value)).toEqual([
    'Todos os quadros',
    'Personalizado',
  ]);
  const summary = workbook.getWorksheet('Resumo por Cliente')!;
  expect([summary.getCell('A2').value, summary.getCell('B2').value]).toEqual(['Total', 1.5]);
  expect(workbook.getWorksheet('Horas por pessoa')!.getCell('E2').value).toBe('Projeto relatório');

  const pdf = await exported('pdf');
  expect(pdf.statusCode, pdf.body).toBe(200);
  expect(pdf.headers['content-type']).toContain('application/pdf');
  const text = pdfPageTexts(pdf.rawPayload).flat();
  expect(text.slice(0, 1)).toEqual(['Horas por projeto']);
  expect(text).toContain('Cliente relatório');
  expect(text).toContain('1h 30m 00s');

  expect((await exported('xlsx', { cookie: memberCookie })).statusCode).toBe(403);
});

// The form's Usuário list keeps to the chosen Equipe (owner report 2026-12-21): each person in the
// options names the teams they are in, the teams the viewer may see.
it('options name, for each person, the teams they are in', async () => {
  const team = await made('/teams', { name: 'Equipe das opções' });
  await test.db.insert(teamMembers).values({ companyId, userId: managerId, teamId: team.id });

  const response = await test.app.inject({
    method: 'GET',
    url: '/api/v1/reports/options',
    headers: { cookie },
  });

  expect(response.statusCode, response.body).toBe(200);
  const people: { id: string; teamIds: string[] }[] = response.json().users;
  expect(people.find((person) => person.id === managerId)!.teamIds).toContain(team.id);
  expect(people.find((person) => person.id === userId)!.teamIds).not.toContain(team.id);
});
