// Optional downloads from either the filter form or the on-screen consultation.
import type { ReportFilters } from '@rr/shared';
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

export async function downloadTimesheet(filters: ReportFilters, format: 'xlsx' | 'pdf') {
  saveDownload(await api.exportTimesheet(filters, format));
}
