// The pieces every report workbook is made of, in the style of Runrun.it's exports: a
// "Filtro aplicado" cover sheet, then each list as an Excel table with typed, formatted columns.
// Cells hold plain values (numbers, dates, strings), never inferred formulas.
import ExcelJS from 'exceljs';
import { displayDate } from './timesheet-table.js';

export type WorkbookCell = string | number | Date | null;

// Number formats of Runrun.it's workbooks, and the ones our own lists add.
export const TEXT = '@';
export const WHOLE_NUMBER = '0';
export const DAY = 'd/m/yy';
export const HOURS = '0.00';
export const SHARE = '0.00%';

const FONT = 'Arial';
const COVER_TEXT_COLOR = { argb: 'FF566268' };
const COVER_FILTER_COLOR = { argb: 'FF95989A' };

export type TableColumn = { header: string; width: number; numFmt: string };

/**
 * One list as an Excel table in Runrun.it's style. Excel repairs a file whose table has only its
 * header, so an empty list keeps one empty row.
 */
export function addTable(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  tableName: string,
  columns: TableColumn[],
  rows: WorkbookCell[][],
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
export function generatedAt(now: Date, timeZone: string): string {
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

export type Cover = {
  title: string;
  from: string;
  to: string;
  now: Date;
  timeZone: string;
  filterLabels: string[];
  /** A closing line for whoever reads the file, such as where our columns differ. */
  note?: string;
};

/** The "Filtro aplicado" sheet: the period, when it was made, and one line per filter. */
export function addCover(workbook: ExcelJS.Workbook, cover: Cover) {
  const sheet = workbook.addWorksheet('Filtro aplicado', { views: [{ showGridLines: false }] });
  sheet.columns = [{ width: 3 }, { width: 30 }, { width: 53 }];
  const heading = { name: FONT, size: 13, color: COVER_TEXT_COLOR };
  const filterLine = { name: FONT, size: 12, color: COVER_FILTER_COLOR };
  const write = (address: string, value: string, font: Partial<ExcelJS.Font>) => {
    sheet.getCell(address).value = value;
    sheet.getCell(address).font = font;
  };
  sheet.mergeCells('B2:C2');
  write('B2', cover.title, { name: FONT, size: 21, color: COVER_TEXT_COLOR });
  sheet.getRow(2).height = 30;
  write('B3', 'Dados para:', heading);
  write('C3', `${displayDate(cover.from)} até ${displayDate(cover.to)}`, heading);
  write('B4', 'Relatório gerado em:', heading);
  write('C4', generatedAt(cover.now, cover.timeZone), heading);
  write('B7', 'Filtro aplicado', heading);
  cover.filterLabels.forEach((label, index) => write(`B${9 + index}`, label, filterLine));
  if (cover.note) write(`B${11 + cover.filterLabels.length}`, cover.note, filterLine);
}

/** The finished workbook's bytes. */
export async function workbookBytes(workbook: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
