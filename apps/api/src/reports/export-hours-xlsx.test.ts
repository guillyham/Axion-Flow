// The Horas por projeto XLSX holds the PDF's content as numbers people can sum and filter.
// Synthetic data only.
import ExcelJS from 'exceljs';
import { expect, it } from 'vitest';
import { sampleHoursReport } from '../test/hours-report-sample.js';
import { exportHoursXlsx } from './export-hours-xlsx.js';

const filterLabels = ['Todos os quadros', 'Todos os clientes', 'Últimos 30 dias'];

async function workbookOf(report = sampleHoursReport()) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await exportHoursXlsx({ ...report, filterLabels })) as never);
  return workbook;
}

function rowsOf(sheet: ExcelJS.Worksheet): unknown[][] {
  const rows: unknown[][] = [];
  sheet.eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
  return rows;
}

it('has a cover, the client summary and one row per person, client and project', async () => {
  const workbook = await workbookOf();
  expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
    'Filtro aplicado',
    'Resumo por Cliente',
    'Horas por pessoa',
  ]);
  const cover = workbook.getWorksheet('Filtro aplicado')!;
  expect(cover.getCell('B2').value).toBe('Horas por projeto');
  expect(cover.getCell('C3').value).toBe('11/11/2026 até 10/12/2026');
  expect(cover.getCell('C4').value).toBe('10/12/26 09:31:38');
  expect([9, 10, 11].map((row) => cover.getCell(`B${row}`).value)).toEqual(filterLabels);
});

it('summarises by client in hours and shares of the total, as numbers', async () => {
  const sheet = (await workbookOf()).getWorksheet('Resumo por Cliente')!;
  expect(rowsOf(sheet)).toEqual([
    ['Cliente', 'Horas Registradas', '% Horas Registradas'],
    ['Total', 30, 1],
    ['Beta', 20, 20 / 30],
    ['Alfa', 10, 10 / 30],
  ]);
  expect(['A2', 'B2', 'C2'].map((cell) => sheet.getCell(cell).numFmt)).toEqual([
    '@',
    '0.00',
    '0.00%',
  ]);
});

it("lists each person's projects with Horas Úteis, Férias days and the share of Horas Úteis", async () => {
  const sheet = (await workbookOf()).getWorksheet('Horas por pessoa')!;
  const rows = rowsOf(sheet);
  expect(rows[0]).toEqual([
    'Usuário',
    'Horas Úteis',
    'Férias (dias)',
    'Cliente',
    'Projeto',
    'Horas Registradas',
    'Horas Registradas / Horas Úteis',
  ]);
  expect(rows.slice(1)).toEqual([
    ['Ana Exemplo', 40, 0, 'Beta', 'Projeto três', 7, 7 / 40],
    ['Ana Exemplo', 40, 0, 'Beta', 'Projeto dois', 3, 3 / 40],
    ['Ana Exemplo', 40, 0, 'Alfa', 'Projeto um', 2, 2 / 40],
    // Without Horas Úteis there is no share: the cell stays empty.
    ['Bruno Exemplo', 0, 3, 'Beta', 'Projeto dois', 10],
    ['Bruno Exemplo', 0, 3, 'Alfa', 'Projeto um', 8],
  ]);
  const formats = Array.from(
    { length: 7 },
    (_, index) => sheet.getRow(2).getCell(index + 1).numFmt,
  );
  expect(formats).toEqual(['@', '0.00', '0', '@', '@', '0.00', '0.00%']);
});

it('opens without repairs when there is no time in the period', async () => {
  const empty = { ...sampleHoursReport(), totalSeconds: 0, clients: [], people: [] };
  const workbook = await workbookOf(empty);
  const sheet = workbook.getWorksheet('Horas por pessoa')!;
  const [table] = sheet.getTables() as unknown as { table: { tableRef: string } }[];
  expect(table!.table.tableRef).toBe('A1:G2');
});
