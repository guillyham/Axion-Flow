// The on-screen consultation shares the export's columns and values, with bounded response pages.
import type { TimesheetReport } from '@rr/shared';
import type { TimesheetData } from './timesheet-data.js';
import { boundedPage, PAGE_SIZE } from './timesheet-pages.js';
import {
  justificationColumns,
  justificationRows,
  timesheetColumns,
  timesheetRows,
  type ReportCell,
} from './timesheet-table.js';

const serializableRows = (rows: ReportCell[][]) =>
  rows.map((row) =>
    row.map((value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value)),
  );

/** `data` holds the lines of one page already; justifications are few and paged here. */
export function timesheetReport(
  data: TimesheetData,
  requestedJustificationPage: number,
): TimesheetReport {
  const justificationPage = boundedPage(requestedJustificationPage, data.justifications.length);
  const justifications = data.justifications.slice(
    (justificationPage - 1) * PAGE_SIZE,
    justificationPage * PAGE_SIZE,
  );
  return {
    companyName: data.company.name,
    timezone: data.company.timezone,
    generatedAt: data.now.toISOString(),
    from: data.filters.from,
    to: data.filters.to,
    filterLabels: data.filterLabels,
    totalSeconds: data.totalSeconds,
    page: data.page,
    pageSize: PAGE_SIZE,
    totalRows: data.totalRows,
    columns: timesheetColumns,
    rows: serializableRows(timesheetRows(data)),
    justificationColumns,
    justificationPage,
    totalJustifications: data.justifications.length,
    justifications: serializableRows(justificationRows({ justifications })),
  };
}
