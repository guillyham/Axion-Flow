// URL-preserved sidebar choices become the common SQL task-filter parameters.
import { readStoredFilters } from '../board/filters.js';
import { taskFilterParams } from '../board/serverFilters.js';

export function encodedSidebarFilters(fields: string | undefined): string | undefined {
  if (!fields) return undefined;
  const filters = taskFilterParams(
    readStoredFilters(fields),
    { onlyMine: false, personId: '' },
    new Date(),
  );
  return Object.keys(filters).length === 0 ? undefined : JSON.stringify(filters);
}

export function withSidebarFilters<Query extends { fields?: string; taskFilters?: string }>(
  query: Query,
) {
  const { fields, ...parameters } = query;
  return { ...parameters, taskFilters: parameters.taskFilters ?? encodedSidebarFilters(fields) };
}
