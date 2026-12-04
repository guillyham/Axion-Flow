// Where a task is open already (owner request 2026-12-03: "if a task is already open, clicking
// on the task again we then open its tab, system wide"). A task that is open is never opened a
// second time: a click anywhere goes to its tab (or highlights it, for people who stay on the
// screen) or brings its mini window forward (taskOpening.ts for the windows a view opens,
// taskNavigation.ts and TaskNavigationGuard.tsx for every navigation).
// The large task window needs no rule: it is modal, so nothing else can be clicked while it shows.

/** The open tabs (in strip order) and the tasks in a mini window shown on this screen. */
export type OpenTasks = { taskTabs: readonly number[]; miniWindowNumbers: readonly number[] };

export type OpenTaskPlace = 'tab' | 'miniWindow';

/** The tab first: it is where "its tab" sends the person, even with a mini window too. */
export function whereTaskIsOpen(number: number, open: OpenTasks): OpenTaskPlace | null {
  if (open.taskTabs.includes(number)) return 'tab';
  if (open.miniWindowNumbers.includes(number)) return 'miniWindow';
  return null;
}

/** The task number of a task page's path (`/tasks/12`), or null for any other path. */
export function taskNumberOfPath(pathname: string): number | null {
  const match = /^\/tasks\/(\d+)\/?$/.exec(pathname);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}
