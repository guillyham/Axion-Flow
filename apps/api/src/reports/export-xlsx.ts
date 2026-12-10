// Real XLSX downloads, with numeric hours/dates and plain string cells (never inferred formulas).
// Layout and cell formats follow Runrun.it's "Timesheet Por Cliente" workbook, so spreadsheets
// people built on that file keep working: a cover sheet, then each list as an Excel table.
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

/** What the workbook shows: the report's data, of the company only its name and time zone. */
export type TimesheetWorkbookData = Pick<
  ReportTimeData,
  'filters' | 'now' | 'rows' | 'memberships' | 'taskTagRows' | 'justifications' | 'filterLabels'
> & { company: Pick<ReportTimeData['company'], 'name' | 'timezone'> };

// Number formats of Runrun.it's workbook.
const TEXT = '@';
const WHOLE_NUMBER = '0';
const DAY = 'd/m/yy';
const HOURS = '0.00';

const FONT = 'Arial';
const COVER_TEXT_COLOR = { argb: 'FF566268' };
const COVER_FILTER_COLOR = { argb: 'FF95989A' };

type TableColumn = { header: string; width: number; numFmt: string };

const timesheetFormats: Record<string, string> = {
  'ID da tarefa principal': WHOLE_NUMBER,
  'ID da Tarefa': WHOLE_NUMBER,
  Data: DAY,
  'Total de horas': HOURS,
};
const timesheetWidths = [20, 20, 34, 30, 30, 20, 24, 18, 38, 16, 65, 12, 16, 20, 28, 24, 28, 32];
const justificationFormats: Record<string, string> = { Data: DAY, 'ID da Tarefa': WHOLE_NUMBER };
const justificationWidths = [16, 26, 65, 18, 55];

function tableColumns(headers: string[], formats: Record<string, string>, widths: number[]) {
  return headers.map((header, index) => ({
    header,
    width: widths[index] ?? 24,
    numFmt: formats[header] ?? TEXT,
  }));
}

/**
 * One list as an Excel table in Runrun.it's style. Excel repairs a file whose table has only its
 * header, so an empty list keeps one empty row.
 */
function addTable(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  tableName: string,
  columns: TableColumn[],
  rows: ReportCell[][],
) {
  const sheet = workbook.addWorksheet(sheetName);
  sheet.addTable({
    name: tableName,
    ref: 'A1',
    headerRow: true,
    style: { theme: 'TableStyleMedium2', showRowStripes: false },
    columns: columns.map((column) => ({ name: column.header, filterButton: true })),
    rows: rows.length > 0 ? rows : [columns.map(() => null)],
  });
  columns.forEach((column, index) => {
    const sheetColumn = sheet.getColumn(index + 1);
    sheetColumn.width = column.width;
    sheetColumn.numFmt = column.numFmt;
    sheetColumn.font = { name: FONT, size: 11 };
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

/** `now` as Runrun.it's cover writes it, in the company's time zone: 10/12/26 09:00:16. */
function generatedAt(now: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`;
}

/** The "Filtro aplicado" sheet: the period, when it was made, and one line per filter. */
function addCover(workbook: ExcelJS.Workbook, data: TimesheetWorkbookData) {
  const cover = workbook.addWorksheet('Filtro aplicado', { views: [{ showGridLines: false }] });
  cover.columns = [{ width: 3 }, { width: 30 }, { width: 53 }];
  const heading = { name: FONT, size: 13, color: COVER_TEXT_COLOR };
  const filterLine = { name: FONT, size: 12, color: COVER_FILTER_COLOR };
  const write = (address: string, value: string, font: Partial<ExcelJS.Font>) => {
    cover.getCell(address).value = value;
    cover.getCell(address).font = font;
  };
  cover.mergeCells('B2:C2');
  write('B2', 'Timesheet Por Cliente', { name: FONT, size: 21, color: COVER_TEXT_COLOR });
  cover.getRow(2).height = 30;
  write('B3', 'Dados para:', heading);
  write('C3', `${displayDate(data.filters.from)} até ${displayDate(data.filters.to)}`, heading);
  write('B4', 'Relatório gerado em:', heading);
  write('C4', generatedAt(data.now, data.company.timezone), heading);
  write('B7', 'Filtro aplicado', heading);
  data.filterLabels.forEach((label, index) => write(`B${9 + index}`, label, filterLine));
  // Where our columns are filled differently from Runrun.it's, said once for whoever reads it.
  write(
    `B${11 + data.filterLabels.length}`,
    'Equipe: a primeira equipe do usuário. Centro de custo: não disponível. Origem importada: não informada.',
    filterLine,
  );
}

export async function exportTimesheetXlsx(data: TimesheetWorkbookData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = data.company.name;
  workbook.created = data.now;
  addCover(workbook, data);
  addTable(
    workbook,
    'Timesheet Por Cliente',
    'Table1',
    tableColumns(timesheetColumns, timesheetFormats, timesheetWidths),
    timesheetRows(data),
  );
  addTable(
    workbook,
    'Justificativa',
    'Table2',
    tableColumns(justificationColumns, justificationFormats, justificationWidths),
    justificationRows(data),
  );
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
