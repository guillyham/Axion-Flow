// Pending data of the Eu screen (eu.dc.html): checklist and file counts. Time, justifications and
// their reasons are real (eu/timeData.ts for the person's own time, eu/taskTimes.ts for each
// task's in the list, eu/justifications.ts; comment counts are real too, eu/taskCounts.ts;
// followed tasks are real: eu/queries.ts; the person's own task order is real:
// eu/myPriorities.ts). It will arrive later from our
// API, filled by the Runrun.it import; connecting it means replacing this module, with the same
// names and types, by one that reads and writes the server. Until then every read is empty and
// every write does nothing: no sample data, and nothing is written anywhere.
//
// The hooks are hooks (not plain functions) so that their real versions can be TanStack queries
// without the screens changing.

/** How many checklist items and files a task has, for the list's small counts. */
export type PendingTaskCounts = {
  checklistDone: number;
  checklistTotal: number;
  files: number;
};

/** The checklist and file counts of each task, by task number. */
export function usePendingTaskCounts(): ReadonlyMap<number, PendingTaskCounts> {
  return EMPTY_MAP;
}

const EMPTY_MAP: ReadonlyMap<number, never> = new Map<number, never>();
