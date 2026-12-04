// Which filters of the # picker are on (TaskLinkPicker.tsx), remembered in this browser so the
// picker opens the way the person last left it. Este quadro starts on: a link usually points to
// another task of the same sprint. Browser storage may be missing or blocked; then the defaults
// hold.
import { readStorage, writeStorage } from '../browserStorage.js';

export type TaskLinkFilterChoice = {
  /** Only the tasks of the board the task being written is on. */
  isThisBoard: boolean;
  /** Leaves out closed tasks. */
  isOpen: boolean;
  /** Only the tasks the person is assigned to. */
  isMine: boolean;
};

const STORAGE_KEY = 'rr.taskLinkFilters';

export const DEFAULT_TASK_LINK_FILTERS: TaskLinkFilterChoice = {
  isThisBoard: true,
  isOpen: false,
  isMine: false,
};

export function loadTaskLinkFilters(): TaskLinkFilterChoice {
  try {
    const saved = JSON.parse(readStorage(STORAGE_KEY) ?? 'null') as unknown;
    if (typeof saved !== 'object' || saved === null) return DEFAULT_TASK_LINK_FILTERS;
    const read = (name: keyof TaskLinkFilterChoice) => {
      const value = (saved as Record<string, unknown>)[name];
      return typeof value === 'boolean' ? value : DEFAULT_TASK_LINK_FILTERS[name];
    };
    return { isThisBoard: read('isThisBoard'), isOpen: read('isOpen'), isMine: read('isMine') };
  } catch {
    return DEFAULT_TASK_LINK_FILTERS;
  }
}

/** Not remembered when storage refuses it; the picker still works. */
export function saveTaskLinkFilters(choice: TaskLinkFilterChoice): void {
  writeStorage(STORAGE_KEY, JSON.stringify(choice));
}
