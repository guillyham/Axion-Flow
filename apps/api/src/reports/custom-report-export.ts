// A custom report's rows as a download: Excel (.xlsx), with numbers, dates and times as real cells,
// or CSV (UTF-8, comma-separated, as RFC 4180 writes it). Text is always literal: a value that
// starts with "=" stays text in Excel, and in CSV gets a leading apostrophe so a spreadsheet does
// not read it as a formula.
import ExcelJS from 'exceljs';
import type {
  CustomReportCell,
  CustomReportColumnKind,
  CustomReportExportFormat,
  CustomReportResult,
} from '@rr/shared';

/** Excel's own limits for a sheet name: 31 characters, none of []:*?/\ . */
function sheetName(reportName: string): string {
  const cleaned = reportName.replace(/[[\]:*?/\\]/g, ' ').trim();
  return cleaned.slice(0, 31) || 'Relatório';
}

/** `YYYY-MM-DD` or `YYYY-MM-DD HH:MM:SS[.fff]` as the same wall-clock moment, in UTC for Excel. */
function wallClockDate(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2})(\.\d+)?)?$/.exec(text);
  if (!match) return null;
  const [, year, month, day, hours = '0', minutes = '0', seconds = '0', fraction = ''] = match;
  const milliseconds = fraction ? Math.round(Number(fraction) * 1000) : 0;
  return new Date(
    Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hours),
      Number(minutes),
      Number(seconds),
      milliseconds,
    ),
  );
}

/** A cell as Excel should hold it: a number, a date, a boolean or literal text. */
function excelValue(cell: CustomReportCell, kind: CustomReportColumnKind) {
  if (cell === null) return null;
  if (kind === 'number' && typeof cell === 'string') {
    const number = Number(cell);
    return Number.isFinite(number) ? number : cell;
  }
  if ((kind === 'date' || kind === 'timestamp') && typeof cell === 'string') {
    return wallClockDate(cell) ?? cell;
  }
  return cell;
}

const DATE_FORMATS: Partial<Record<CustomReportColumnKind, string>> = {
  date: 'dd/mm/yyyy',
  timestamp: 'dd/mm/yyyy hh:mm:ss',
};

export async function customReportXlsx(
  reportName: string,
  result: CustomReportResult,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName(reportName), {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = result.columns.map((column) => ({
    header: column.name,
    width: Math.min(60, Math.max(12, column.name.length + 4)),
    style: DATE_FORMATS[column.kind] ? { numFmt: DATE_FORMATS[column.kind] } : {},
  }));
  for (const row of result.rows) {
    sheet.addRow(row.map((cell, index) => excelValue(cell, result.columns[index]!.kind)));
  }
  sheet.getRow(1).font = { bold: true };
  if (result.columns.length > 0) {
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: sheet.rowCount, column: result.columns.length },
    };
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Starts that a spreadsheet would read as a formula (OWASP, "CSV injection"). */
const FORMULA_START = /^[=+\-@\t\r]/;

function csvField(cell: CustomReportCell, kind: CustomReportColumnKind): string {
  if (cell === null) return '';
  let text = String(cell);
  if (kind === 'text' && FORMULA_START.test(text)) text = `'${text}`;
  if (!/[",\r\n]/.test(text)) return text;
  return `"${text.replaceAll('"', '""')}"`;
}

export function customReportCsv(result: Pick<CustomReportResult, 'columns' | 'rows'>): Buffer {
  const header = result.columns.map((column) => csvField(column.name, 'text')).join(',');
  const lines = result.rows.map((row) =>
    row.map((cell, index) => csvField(cell, result.columns[index]!.kind)).join(','),
  );
  // The byte order mark tells Excel the file is UTF-8, so accents read right.
  return Buffer.from(`﻿${[header, ...lines].join('\r\n')}\r\n`, 'utf8');
}

/** `relatorio-pessoas-ativas-2026-12-04.xlsx`: ASCII only, as a download header must be. */
export function customReportFilename(
  reportName: string,
  day: string,
  format: CustomReportExportFormat,
): string {
  const slug = reportName
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `relatorio-${slug || 'personalizado'}-${day}.${format}`;
}

export const CUSTOM_REPORT_CONTENT_TYPES: Record<CustomReportExportFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
};
