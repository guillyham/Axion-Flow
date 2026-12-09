// Where each task tab was opened from, and where closing it goes (owner request 2026-12-09: "open
// Eu, open a task, close it, and you land on the board"). Every new navigation to a task records
// the screen it left (TaskNavigationGuard.tsx): its address, which keeps that screen's view (Eu's
// sub-tab, filters, order and search; the Empresa lists' too), and how far it was scrolled.
// Closing the task's tab goes back there (TabStrip.tsx). A task opened from another task goes back
// to that one while it is still a tab. Without an origin the strip works as before.
//
// Kept for this browser tab (sessionStorage), so a reload of the task still knows; another browser
// tab has its own history and so its own origins.
import { readSessionStorage, writeSessionStorage } from '../browserStorage.js';
import type { ScrollPositions } from '../components/pageScroll.js';
import { taskNumberOfPath } from './openTaskPlaces.js';

/** A screen of this app: its address (path and query) and how far it was scrolled. */
export type TaskOrigin = { href: string; scroll: ScrollPositions };

/** After closing the shown task: a screen, a task's tab, the person's board, or Quadros. */
export type CloseDestination =
  | { kind: 'screen'; href: string; scroll: ScrollPositions }
  | { kind: 'task'; number: number }
  | { kind: 'board'; boardId: string }
  | { kind: 'boards' };

const STORAGE_KEY = 'rr.taskOrigins';
/** Enough for every tab a person keeps; the oldest origins go first. */
const MOST_ORIGINS = 100;

type StoredOrigins = [number, TaskOrigin][];

/** Only a path of this app, never another site's address. */
function isOwnPath(href: string): boolean {
  return href.startsWith('/') && !href.startsWith('//');
}

function isOrigin(value: unknown): value is TaskOrigin {
  if (typeof value !== 'object' || value === null) return false;
  const { href, scroll } = value as Record<string, unknown>;
  return typeof href === 'string' && isOwnPath(href) && isScroll(scroll);
}

function isScroll(value: unknown): value is ScrollPositions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((top) => typeof top === 'number');
}

function readOrigins(): StoredOrigins {
  const raw = readSessionStorage(STORAGE_KEY);
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is [number, TaskOrigin] =>
        Array.isArray(entry) && typeof entry[0] === 'number' && isOrigin(entry[1]),
    );
  } catch {
    return [];
  }
}

function writeOrigins(origins: StoredOrigins): void {
  writeSessionStorage(STORAGE_KEY, JSON.stringify(origins.slice(-MOST_ORIGINS)));
}

/** Records where task `number` was opened from; the latest opening wins. */
export function rememberTaskOrigin(number: number, origin: TaskOrigin): void {
  if (!isOwnPath(origin.href)) return;
  const others = readOrigins().filter(([each]) => each !== number);
  writeOrigins([...others, [number, origin]]);
}

export function taskOriginOf(number: number): TaskOrigin | null {
  return readOrigins().find(([each]) => each === number)?.[1] ?? null;
}

export function forgetTaskOrigin(number: number): void {
  writeOrigins(readOrigins().filter(([each]) => each !== number));
}

/**
 * Where closing the shown task goes. `tabsLeft`: the task tabs once it is closed; `nextTab`: the
 * one the strip went to before origins (the next, else the previous); `boardId`: the person's board.
 */
export function whereToGoAfterClosing({
  origin,
  tabsLeft,
  nextTab,
  boardId,
}: {
  origin: TaskOrigin | null;
  tabsLeft: readonly number[];
  nextTab: number | null;
  boardId: string | null;
}): CloseDestination {
  if (origin !== null) {
    const originTask = taskNumberOfPath(origin.href);
    if (originTask === null) {
      return { kind: 'screen', href: origin.href, scroll: origin.scroll };
    }
    if (tabsLeft.includes(originTask)) return { kind: 'task', number: originTask };
  }
  if (nextTab !== null) return { kind: 'task', number: nextTab };
  if (boardId !== null) return { kind: 'board', boardId };
  return { kind: 'boards' };
}
