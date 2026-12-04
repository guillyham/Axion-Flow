// Project exports include only the visible table columns and the matching/selected tasks.
import ExcelJS from 'exceljs';
import { clients, projects } from '@rr/db';
import { newId } from '@rr/shared';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, type TestApp } from '../test/helpers.js';
import { createTaskWorld, type TaskWorld } from '../test/task-fixtures.js';
import { createBoard } from '../commands/boards.js';

let app: TestApp;
let world: TaskWorld;
let cookie: string;
let projectId: string;
let first: number;
let second: number;
beforeAll(async () => {
  app = await buildTestApp();
  world = await createTaskWorld(app.db);
  cookie = await loginAs(app.app, world.admin);
  const clientId = newId();
  projectId = newId();
  await app.db
    .insert(clients)
    .values({ id: clientId, companyId: world.admin.companyId, name: 'Export client' });
  await app.db
    .insert(projects)
    .values({ id: projectId, companyId: world.admin.companyId, clientId, name: 'Export project' });
  first = (
    await world.newTask({
      title: '=not a formula',
      projectId,
      description: 'Private description',
      assigneeIds: [world.member.id],
    })
  ).number;
  second = (await world.newTask({ title: 'Second row', projectId })).number;
  for (let i = 0; i < 31; i++) await world.newTask({ title: `Bulk row ${i}`, projectId });
});
afterAll(async () => app.close());
async function exportTasks(payload: object = {}) {
  return app.app.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/tasks/export`,
    headers: { cookie },
    payload,
  });
}
test('mass export reads every matching row across pagination and only the seven table columns', async () => {
  const result = await exportTasks();
  expect(result.statusCode, result.body).toBe(200);
  expect(result.headers['content-type']).toContain('spreadsheetml');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(result.rawPayload as never);
  const sheet = workbook.worksheets[0]!;
  expect(sheet.rowCount).toBe(34);
  expect(sheet.getRow(1).values).toEqual([
    undefined,
    'ID',
    'Título',
    'Atividade',
    'Estado',
    'Alocados',
    'Progresso',
    'Tags',
  ]);
  expect(sheet.columnCount).toBe(7);
  expect(sheet.getColumn(1).values).toContain(first);
  expect(sheet.getColumn(2).values).toContain('=not a formula');
  expect(sheet.getColumn(2).values).not.toContain('Private description');
  const formulaCell = sheet.getColumn(2).values.findIndex((value) => value === '=not a formula');
  expect(sheet.getCell(formulaCell, 2).type).toBe(ExcelJS.ValueType.String);
});
test('selection and search are honoured without exposing tasks from other projects', async () => {
  const result = await exportTasks({ numbers: [second] });
  expect(result.statusCode, result.body).toBe(200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(result.rawPayload as never);
  expect(workbook.worksheets[0]!.rowCount).toBe(2);
  expect(workbook.worksheets[0]!.getCell('A2').value).toBe(second);
  const foreign = await world.newTask({ title: 'Other project' });
  expect((await exportTasks({ numbers: [foreign.number] })).statusCode).toBe(404);
  const searched = await exportTasks({ search: 'Second row' });
  expect(searched.statusCode).toBe(200);
  const searchBook = new ExcelJS.Workbook();
  await searchBook.xlsx.load(searched.rawPayload as never);
  expect(searchBook.worksheets[0]!.rowCount).toBe(2);
});

test('a member exports only tasks from boards they can see, including within the same project', async () => {
  const hidden = await world.run(createBoard, { name: 'Private export board' });
  const secret = await world.newTask({
    boardId: hidden.board.id,
    projectId,
    title: 'Hidden board task',
  });
  const memberCookie = await loginAs(app.app, world.member);
  const exportAsMember = (payload: object) =>
    app.app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/tasks/export`,
      headers: { cookie: memberCookie },
      payload,
    });
  const result = await exportAsMember({});
  expect(result.statusCode, result.body).toBe(200);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(result.rawPayload as never);
  expect(book.worksheets[0]!.getColumn(1).values).not.toContain(secret.number);
  expect(book.worksheets[0]!.getColumn(1).values).toContain(first);
  expect((await exportAsMember({ numbers: [secret.number] })).statusCode).toBe(404);
});
