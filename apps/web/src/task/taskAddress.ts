// A task's number as addresses carry it: /tasks/<number>, and `?task=<number>` for the task window
// over a board, Equipes or Eu. On its own, apart from the task screens, so the router can read
// addresses without loading those screens (they load on first use).

/** The task number in the URL, or `null` when it is not a positive whole number. */
export function parseTaskNumber(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export type TaskWindowSearch = { task?: number };

/** The board route's search: `?task=<number>` opens that task's window; anything else, none. */
export function taskWindowSearch(search: Record<string, unknown>): TaskWindowSearch {
  const number = parseTaskNumber(String(search.task ?? ''));
  return number === null ? {} : { task: number };
}
