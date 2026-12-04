// The queries of Relatórios › Personalizados, one key family so a save or delete refreshes all.
import { queryOptions, type QueryClient, type QueryFilters } from '@tanstack/react-query';
import { api } from '../../api.js';
import { ownWrites } from '../../live/ownWrites.js';

export const customReportKeys = {
  all: ['reports', 'custom'] as const,
  views: ['reports', 'custom', 'views'] as const,
  report: (id: string) => ['reports', 'custom', 'report', id] as const,
  filters: (id: string) => ['reports', 'custom', 'filters', id] as const,
};

/**
 * What a save, rename or delete of report `id` makes stale: the list, the report and its filter
 * screen. Not the views' columns, nor other reports' filters, which it cannot change.
 */
export function customReportQueriesOf(id: string): QueryFilters[] {
  return [
    { queryKey: customReportKeys.all, exact: true },
    { queryKey: customReportKeys.report(id) },
    { queryKey: customReportKeys.filters(id) },
  ];
}

/**
 * After this tab saved, renamed or deleted report `id`: reload what that changed, and let the
 * save's live echo (live/eventKeys.ts) skip it, since this reload already did.
 */
export async function reloadSavedCustomReport(queryClient: QueryClient, id: string) {
  const changed = customReportQueriesOf(id);
  ownWrites.rememberEntitySaved(id, changed);
  await Promise.all(changed.map((query) => queryClient.invalidateQueries(query)));
}

/** Saved reports and whether this server can run them. */
export const customReportListQuery = queryOptions({
  queryKey: customReportKeys.all,
  queryFn: api.customReports,
});

export function customReportQuery(id: string) {
  return queryOptions({
    queryKey: customReportKeys.report(id),
    queryFn: () => api.customReport(id),
  });
}

/** The filter screen of a saved report: its filters, their choices and the fixed conditions. */
export function customReportFiltersQuery(id: string) {
  return queryOptions({
    queryKey: customReportKeys.filters(id),
    queryFn: () => api.customReportFilters(id),
  });
}
