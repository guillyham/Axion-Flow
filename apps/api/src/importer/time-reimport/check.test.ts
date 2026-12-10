// `pnpm time:reimport --check`: after the run, our hours against Runrun.it's day report and the
// owner's "Timesheet por cliente" exports. The workbooks here are made up in the test.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tasks, type Db } from '@rr/db';
import { useTempDir } from '@rr/db/temp-dirs-vitest';
import { createTestDb } from '@rr/db/testing';
import { eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { createTestUser, seedCompany, type TestUser } from '../../test/helpers.js';
import { fakeSource } from '../fake-runrunit.js';
import { checkReimport } from './check.js';
import { fetchRunrunitTime } from './fetch-time.js';
import { readReferenceWorkbook } from './reference-xlsx.js';
import { runSettings } from './run-reimport.js';
import type { ReportRow } from './runrunit-time.js';
import { linkToRunrunit, seedEntry, seedImportedTask } from './test-setup.js';

let db: Db;
let drop: () => Promise<void>;
let admin: TestUser;
let taskId: string;
let taskNumber: number;
const cache = useTempDir('time-reimport-check-cache');
const out = useTempDir('time-reimport-check-out');
const FROM = '2026-01-01';

beforeEach(async () => {
  ({ db, drop } = await createTestDb());
  ({ admin } = await seedCompany(db));
  await linkToRunrunit(db, admin.companyId, 'user', 'ana-teste', admin.id);
  taskId = await seedImportedTask(db, admin, 700);
  await db
    .update(tasks)
    .set({ createdAt: new Date('2026-01-02T12:00:00Z') })
    .where(eq(tasks.id, taskId));
  taskNumber = (
    await db.select({ number: tasks.number }).from(tasks).where(eq(tasks.id, taskId))
  )[0]!.number;
});

afterEach(async () => {
  await drop();
});

function cell(date: string, seconds: number): ReportRow {
  return {
    user_id: 'ana-teste',
    task_id: 700,
    date,
    task_status_id: null,
    team_id: null,
    automatic_time: seconds,
    manual_time: 0,
    time: seconds,
  };
}

async function fetchReport(rows: ReportRow[]) {
  const { source } = await fakeSource(cache.path, { timeReport: rows });
  await fetchRunrunitTime(source, {
    firstDay: '2026-01-02',
    from: FROM,
    importedTaskIdsFrom: new Set(),
    log: () => {},
  });
  await runSettings(out.path, db, admin.companyId, FROM);
}

/** A workbook shaped like Runrun.it's export: the cover, then the data sheet's columns. */
async function workbook(rows: [person: string, task: number, day: string, hours: number][]) {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Filtro aplicado').addRow(['Filtros']);
  const sheet = book.addWorksheet('Timesheet Por Cliente');
  sheet.addRow([
    'Quadro',
    'Cliente',
    'Usuário',
    'ID da Tarefa',
    'Data',
    'Total de horas',
    'Horas registradas automaticamente?',
  ]);
  for (const [person, task, day, hours] of rows) {
    sheet.addRow(['Quadro', 'Cliente', person, task, new Date(`${day}T00:00:00Z`), hours, 'Sim']);
  }
  const file = join(out.path, `referencia-${Math.random().toString(36).slice(2)}.xlsx`);
  await book.xlsx.writeFile(file);
  return file;
}

function check(referenceFiles: string[] = []) {
  return checkReimport({
    db,
    companyId: admin.companyId,
    cacheDir: cache.path,
    outDir: out.path,
    from: FROM,
    referenceFiles,
  });
}

it('equal totals give no difference', async () => {
  await fetchReport([cell('2026-03-02', 1800)]);
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-03-02',
    durationSeconds: 1800,
  });
  const file = await workbook([['Ana Admin', taskNumber, '2026-03-02', 0.5]]);
  expect(await check([file])).toEqual({ differences: 0 });
});

it('a missing day is listed', async () => {
  await fetchReport([cell('2026-03-02', 1800), cell('2026-03-03', 600)]);
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-03-02',
    durationSeconds: 1800,
  });
  const file = await workbook([
    ['Ana Admin', taskNumber, '2026-03-02', 0.5],
    ['Ana Admin', taskNumber, '2026-03-03', 600 / 3600],
  ]);
  const { differences } = await check([file]);
  expect(differences).toBe(2); // the month against the report, the day against the file
  const listed = await readFile(join(out.path, 'check-differences.csv'), 'utf8');
  expect(listed).toContain('2026-03-03');
});

it("adds up a reference file's repeated rows for one person, task and day", async () => {
  const file = await workbook([
    ['Ana Admin', taskNumber, '2026-03-02', 0.25],
    ['Ana Admin', taskNumber, '2026-03-02', 0.25],
  ]);
  const reference = await readReferenceWorkbook(file);
  expect(reference.rows).toEqual([
    { taskNumber, personName: 'Ana Admin', day: '2026-03-02', seconds: 1800 },
  ]);
  expect([reference.from, reference.to]).toEqual(['2026-03-02', '2026-03-02']);
});

it('lists a name in the reference file that matches nobody here', async () => {
  await fetchReport([]);
  const file = await workbook([['Pessoa Desconhecida', taskNumber, '2026-03-02', 1]]);
  const { differences } = await check([file]);
  expect(differences).toBe(1);
  expect(await readFile(join(out.path, 'check.md'), 'utf8')).toContain('Pessoa Desconhecida');
});

it("two people with the same name: the one with hours on the export's tasks is compared", async () => {
  await fetchReport([cell('2026-03-02', 1800)]);
  await createTestUser(db, admin, { name: 'Ana Admin', isActive: false });
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-03-02',
    durationSeconds: 1800,
  });
  const file = await workbook([['Ana Admin', taskNumber, '2026-03-02', 0.5]]);
  expect(await check([file])).toEqual({ differences: 0 });
});

it("names people as Runrun.it does, through its report's ids, when the name here differs", async () => {
  await fetchReport([{ ...cell('2026-03-02', 1800), user_name: 'Aninha' }]);
  await seedEntry(db, admin.companyId, {
    taskId,
    userId: admin.id,
    source: 'imported',
    workedOn: '2026-03-02',
    durationSeconds: 1800,
  });
  const file = await workbook([['Aninha', taskNumber, '2026-03-02', 0.5]]);
  expect(await check([file])).toEqual({ differences: 0 });
});
