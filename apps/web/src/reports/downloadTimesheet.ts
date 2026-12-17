// Report downloads (Timesheet and Horas por projeto), from the filter form or the on-screen
// consultation.
import type { ReportFilters, ReportPeriod, TimesheetExportChoices } from '@rr/shared';
import { api } from '../api.js';

/** Hands a file the API returned to the browser, which saves it under the server's name. */
export function saveDownload(download: { blob: Blob; filename: string }) {
  const url = URL.createObjectURL(download.blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = download.filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** `period` is the form's choice, named on the export's cover. */
export async function downloadTimesheet(
  choices: TimesheetExportChoices,
  format: 'xlsx' | 'pdf',
  period: ReportPeriod,
) {
  saveDownload(await api.exportTimesheet(choices, format, period));
}

/** The Horas por projeto report as a file; `period` is named on its first page. */
export async function downloadHoursReport(
  filters: ReportFilters,
  format: 'xlsx' | 'pdf',
  period: ReportPeriod,
) {
  saveDownload(await api.exportHoursReport(filters, format, period));
}
