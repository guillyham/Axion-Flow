// Real XLSX downloads, with numeric hours/dates and plain string cells (never inferred formulas).
import ExcelJS from 'exceljs';
import type { ReportTimeData } from './time-data.js';
import {
  displayDate,
  justificationColumns,
  justificationRows,
  timesheetColumns,
  timesheetRows,
  type ReportCell,
} from './timesheet-table.js';

function addTable(
  workbook: ExcelJS.Workbook,
  name: string,
  columns: string[],
  rows: ReportCell[][],
  widths: number[],
) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns.map((header, index) => ({ header, width: widths[index] ?? 24 }));
  sheet.addRows(rows);
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: sheet.rowCount, column: columns.length },
  };
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF28364A' } };
  sheet.getRow(1).height = 42;
  sheet.eachRow((row, rowNumber) => {
    row.alignment = { vertical: 'top', wrapText: true };
    if (rowNumber === 1) return;
    let lines = 1;
    row.eachCell((cell, column) => {
      if (typeof cell.value !== 'string') return;
      const width = Math.max(8, (widths[column - 1] ?? 24) - 2);
      lines = Math.max(
        lines,
        ...cell.value.split('\n').map((line) => Math.ceil(line.length / width)),
      );
    });
    row.height = lines * 15 + 4;
  });
  sheet.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: '1:1',
  };
  return sheet;
}

export async function exportTimesheetXlsx(data: ReportTimeData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = data.company.name;
  workbook.created = data.now;
  const cover = workbook.addWorksheet('Filtro aplicado');
  cover.columns = [{ width: 3 }, { width: 32 }, { width: 65 }];
  cover.mergeCells('B2:C2');
  cover.getCell('B2').value = 'Timesheet Por Cliente';
  cover.getCell('B2').font = { size: 21, color: { argb: 'FF566268' } };
  cover.getRow(2).height = 30;
  cover.getCell('B3').value = 'Dados para:';
  cover.getCell('C3').value =
    `${displayDate(data.filters.from)} até ${displayDate(data.filters.to)}`;
  cover.getCell('B4').value = 'Relatório gerado em:';
  cover.getCell('C4').value = new Intl.DateTimeFormat('pt-BR', {
    timeZone: data.company.timezone,
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(data.now);
  cover.getCell('B7').value = 'Filtro aplicado';
  data.filterLabels.forEach((label, index) => {
    const rowNumber = 9 + index;
    cover.mergeCells(`B${rowNumber}:C${rowNumber}`);
    cover.getCell(`B${rowNumber}`).value = label;
    cover.getRow(rowNumber).height = Math.min(409, Math.max(20, Math.ceil(label.length / 90) * 16));
  });
  cover.getCell(`B${11 + data.filterLabels.length}`).value =
    'Equipe: vínculos atuais do usuário. Centro de custo: não disponível. Origem importada: não informada.';
  cover.mergeCells(`B${11 + data.filterLabels.length}:C${11 + data.filterLabels.length}`);
  cover.getRow(11 + data.filterLabels.length).height = 32;
  cover.eachRow((row) => {
    row.alignment = { vertical: 'top', wrapText: true };
  });
  const sheet = addTable(
    workbook,
    'Timesheet Por Cliente',
    timesheetColumns,
    timesheetRows(data),
    [20, 20, 34, 30, 30, 20, 24, 18, 38, 16, 65, 12, 16, 20, 28, 24, 28, 32],
  );
  sheet.getColumn(13).numFmt = 'dd/mm/yyyy';
  sheet.getColumn(14).numFmt = '0.000000';
  const justifications = addTable(
    workbook,
    'Justificativa',
    justificationColumns,
    justificationRows(data),
    [16, 26, 65, 18, 55],
  );
  justifications.getColumn(1).numFmt = 'dd/mm/yyyy';
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
