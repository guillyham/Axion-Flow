// The Timesheet Por Cliente XLSX download, with numeric hours/dates and plain string cells.
// Layout and cell formats follow Runrun.it's "Timesheet Por Cliente" workbook, so spreadsheets
// people built on that file keep working: a cover sheet, then each list as an Excel table.
import ExcelJS from 'exceljs';
import type { ReportTimeData } from './time-data.js';
import {
  justificationColumns,
  justificationRows,
  timesheetColumns,
  timesheetRows,
} from './timesheet-table.js';
import {
  addCover,
  addTable,
  DAY,
  HOURS,
  TEXT,
  WHOLE_NUMBER,
  workbookBytes,
  type TableColumn,
} from './xlsx-layout.js';

/** What the workbook shows: the report's data, of the company only its name and time zone. */
export type TimesheetWorkbookData = Pick<
  ReportTimeData,
  'filters' | 'now' | 'rows' | 'memberships' | 'taskTagRows' | 'justifications' | 'filterLabels'
> & { company: Pick<ReportTimeData['company'], 'name' | 'timezone'> };

const timesheetFormats: Record<string, string> = {
  'ID da tarefa principal': WHOLE_NUMBER,
  'ID da Tarefa': WHOLE_NUMBER,
  Data: DAY,
  'Total de horas': HOURS,
};
const timesheetWidths = [20, 20, 34, 30, 30, 20, 24, 18, 38, 16, 65, 12, 16, 20, 28, 24, 28, 32];
const justificationFormats: Record<string, string> = { Data: DAY, 'ID da Tarefa': WHOLE_NUMBER };
const justificationWidths = [16, 26, 65, 18, 55];

function tableColumns(
  headers: string[],
  formats: Record<string, string>,
  widths: number[],
): TableColumn[] {
  return headers.map((header, index) => ({
    header,
    width: widths[index] ?? 24,
    numFmt: formats[header] ?? TEXT,
  }));
}

export async function exportTimesheetXlsx(data: TimesheetWorkbookData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = data.company.name;
  workbook.created = data.now;
  addCover(workbook, {
    title: 'Timesheet Por Cliente',
    from: data.filters.from,
    to: data.filters.to,
    now: data.now,
    timeZone: data.company.timezone,
    filterLabels: data.filterLabels,
    // Where our columns are filled differently from Runrun.it's, said once for whoever reads it.
    note: 'Equipe: a primeira equipe do usuário. Centro de custo: não disponível. Origem importada: não informada.',
  });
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
  return workbookBytes(workbook);
}
