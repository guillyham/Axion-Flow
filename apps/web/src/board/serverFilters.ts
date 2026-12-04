// The board's filters as the query of `GET /tasks` and `GET /boards/:id/task-counts`, for the
// done columns, which load a page at a time and so are filtered on the server (filters.ts has the
// rules). "Só as minhas" is `assignedTo`; the shared Coluna filter also narrows task lists.
// The values depend only on the filters and the person's day, so the query keys built from them
// stay the same all day and a refetch never starts just because time passed.
import { dateRangeParam, type TaskFilterParams } from '@rr/shared';
import { DATE_FIELDS, windowRange, type BoardFilters } from './filters.js';

const joined = (ids: readonly string[] = []) => (ids.length === 0 ? undefined : ids.join(','));

export function taskFilterParams(
  filters: BoardFilters,
  { onlyMine, personId }: { onlyMine: boolean; personId: string },
  now: Date,
): TaskFilterParams {
  const params: Record<string, string | undefined> = {
    boardIds: joined(filters.boardIds),
    stageIds: joined(filters.stageIds),
    followerIds: joined(filters.followerIds),
    urgent: filters.urgentValues?.length === 1 ? filters.urgentValues[0] : undefined,
    assignedTo: onlyMine ? personId : undefined,
    assigneeIds: joined(filters.assigneeIds),
    creatorIds: joined(filters.creatorIds),
    projectIds: joined(filters.projectIds),
    clientIds: joined(filters.clientIds),
    typeIds: joined(filters.typeIds),
    tagIds: joined(filters.tagIds),
  };
  // The date fields are named as the query names them: due, start, created, updated.
  for (const field of DATE_FIELDS) {
    const window = filters.dates[field];
    if (window !== undefined) params[field] = dateRangeParam(windowRange(window, now));
  }
  return withoutEmpty(params);
}

/** Only the filters that have a value, so equal filters always make the same query key. */
function withoutEmpty(params: Record<string, string | undefined>): TaskFilterParams {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(params)) if (value !== undefined) kept[name] = value;
  return kept;
}
