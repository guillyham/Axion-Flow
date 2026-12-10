// The XLSX export's layout and cell formats follow the Runrun.it "Timesheet Por Cliente" workbook,
// so spreadsheets people built on that file keep working. Synthetic data only.
import ExcelJS from 'exceljs';
import { expect, it } from 'vitest';
import { exportTimesheetXlsx, type TimesheetWorkbookData } from './export-xlsx.js';
import type { TimeRecord } from './time-records.js';

function line(overrides: Partial<TimeRecord> = {}): TimeRecord {
  return {
    id: 'entry-1',
    taskId: 'task-1',
    board: 'Quadro exemplo',
    clientId: 'client-1',
    client: 'Cliente exemplo',
    clientCode: null,
    projectId: 'project-1',
    project: 'Projeto exemplo',
    type: 'Desenvolvimento',
    userId: 'person-1',
    user: 'Pessoa Exemplo',
    avatar: null,
    mainTaskNumber: null,
    mainTaskTitle: null,
    taskNumber: 101,
    taskTitle: 'Tarefa exemplo',
    urgent: false,
    workedOn: '2026-11-23',
    seconds: 5400,
    source: 'timer',
    startedAt: null,
    endedAt: null,
    note: null,
    stage: 'Trabalhando',
    ...overrides,
  };
}

function reportData(overrides: Partial<TimesheetWorkbookData> = {}): TimesheetWorkbookData {
  return {
    company: { name: 'Empresa exemplo', timezone: 'America/Sao_Paulo' },
    filters: { from: '2026-11-11', to: '2026-12-10', tagIds: [] },
    now: new Date('2026-12-10T12:00:16Z'), // 09:00:16 in São Paulo.
    rows: [line(), line({ id: 'entry-2', taskNumber: 102, seconds: 1234 })],
    memberships: [],
    taskTagRows: [],
    justifications: [{ date: '2026-11-24', user: 'Pessoa Exemplo', reason: 'Médico', details: '' }],
    filterLabels: [
      'Todos os quadros',
      'Todos os clientes',
      'Todos os projetos',
      'Todas as equipes',
      'Todos os usuários',
      'Últimos 30 dias',
    ],
    ...overrides,
  };
}

/** A table as ExcelJS reads it back; its typings describe `getTables()` wrongly. */
type LoadedTable = { name: string; table: { tableRef: string; style: object } };

function tablesOf(sheet: ExcelJS.Worksheet): LoadedTable[] {
  return sheet.getTables() as unknown as LoadedTable[];
}

async function workbookOf(data: TimesheetWorkbookData) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await exportTimesheetXlsx(data)) as never);
  return workbook;
}

it('formats every timesheet column like Runrun.it: text as text, ids as numbers, d/m/yy dates, 0.00 hours', async () => {
  const sheet = (await workbookOf(reportData())).getWorksheet('Timesheet Por Cliente')!;
  const formats = Array.from(
    { length: 18 },
    (_, index) => sheet.getRow(2).getCell(index + 1).numFmt,
  );
  expect(formats).toEqual([
    '@', // Quadro
    '@', // Cliente
    '@', // Projeto
    '@', // Tipo
    '@', // Equipe
    '@', // Centro de custo
    '@', // Usuário
    '0', // ID da tarefa principal
    '@', // Título da tarefa principal
    '0', // ID da Tarefa
    '@', // Título da tarefa
    '@', // Urgente
    'd/m/yy', // Data
    '0.00', // Total de horas
    '@', // Horas registradas automaticamente?
    '@', // Etapa
    '@', // Tags
    '@', // Código customizado de cliente
  ]);
  expect(sheet.getCell('N2').value).toBe(1.5);
  expect(sheet.getCell('J2').value).toBe(101);
});

it('formats the Justificativa columns like Runrun.it', async () => {
  const sheet = (await workbookOf(reportData())).getWorksheet('Justificativa')!;
  const formats = Array.from(
    { length: 5 },
    (_, index) => sheet.getRow(2).getCell(index + 1).numFmt,
  );
  expect(formats).toEqual(['d/m/yy', '@', '@', '0', '@']);
});

it('lays both lists out as Excel tables in the style Runrun.it uses, without a separate filter or frozen header', async () => {
  const workbook = await workbookOf(reportData());
  const timesheet = workbook.getWorksheet('Timesheet Por Cliente')!;
  const justifications = workbook.getWorksheet('Justificativa')!;
  const [timesheetTable] = tablesOf(timesheet);
  const [justificationTable] = tablesOf(justifications);
  expect(timesheetTable!.name).toBe('Table1');
  expect(justificationTable!.name).toBe('Table2');
  expect(timesheetTable!.table.tableRef).toBe('A1:R3');
  expect(justificationTable!.table.tableRef).toBe('A1:E2');
  expect(timesheetTable!.table.style).toMatchObject({
    theme: 'TableStyleMedium2',
    showRowStripes: false,
  });
  expect(timesheet.autoFilter).toBeUndefined();
  expect(timesheet.views ?? []).not.toContainEqual(expect.objectContaining({ state: 'frozen' }));
  expect(timesheet.getCell('A1').value).toBe('Quadro');
});

it('keeps one empty row in a table with nothing to list, so Excel opens the file without repairs', async () => {
  const workbook = await workbookOf(reportData({ rows: [], justifications: [] }));
  const [timesheetTable] = tablesOf(workbook.getWorksheet('Timesheet Por Cliente')!);
  const [justificationTable] = tablesOf(workbook.getWorksheet('Justificativa')!);
  expect(timesheetTable!.table.tableRef).toBe('A1:R2');
  expect(justificationTable!.table.tableRef).toBe('A1:E2');
});

it('writes the cover like Runrun.it: one filter per line, period last, gridlines hidden, generated time as dd/mm/yy', async () => {
  const cover = (await workbookOf(reportData())).getWorksheet('Filtro aplicado')!;
  expect(cover.getCell('B2').value).toBe('Timesheet Por Cliente');
  expect(cover.getCell('B3').value).toBe('Dados para:');
  expect(cover.getCell('C3').value).toBe('11/11/2026 até 10/12/2026');
  expect(cover.getCell('B4').value).toBe('Relatório gerado em:');
  expect(cover.getCell('C4').value).toBe('10/12/26 09:00:16');
  expect(cover.getCell('B7').value).toBe('Filtro aplicado');
  expect([9, 10, 11, 12, 13, 14].map((row) => cover.getCell(`B${row}`).value)).toEqual([
    'Todos os quadros',
    'Todos os clientes',
    'Todos os projetos',
    'Todas as equipes',
    'Todos os usuários',
    'Últimos 30 dias',
  ]);
  expect(cover.getCell('B9').isMerged).toBe(false);
  expect(cover.views[0]?.showGridLines).toBe(false);
  expect(cover.getCell('B2').font).toMatchObject({ name: 'Arial', size: 21 });
  expect(cover.getCell('B3').font).toMatchObject({ name: 'Arial', size: 13 });
  expect(cover.getCell('B9').font).toMatchObject({ name: 'Arial', size: 12 });
});
