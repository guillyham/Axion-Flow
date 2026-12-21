// Where each screen tab was last (screen-tabs/screenTabs.ts). Only a tab's path is stored on the
// server; its filters, in the query string, change often and would write an event each time, so
// the full address is kept here, for this browser tab (sessionStorage, like the board's place in
// board/boardScroll.ts). Clicking the tab goes back to that address: the screen comes back with
// its filters. On another machine a tab opens at its screen's own address.
// The task window over a screen (`?task=`) is left out, so a tab never reopens a window closed long
// ago; Eu remembers its own view (eu/euViewMemory), so its tab always goes to plain `/eu`.
// Also the skip mark: the app's own moves (the landing after sign-in, where closing a tab goes) mark
// the page they go to, and its arrival opens no screen tab (screen-tabs/useScreenTabRecorder.ts).
import { readSessionStorage, writeSessionStorage } from '../browserStorage.js';

const STORAGE_KEY = 'rr.screenTabAddresses';

/** The search keys that open something over the screen rather than filter it. */
const KEYS_LEFT_OUT = new Set(['task']);

type StoredAddresses = Record<string, string>;

function readAddresses(): StoredAddresses {
  const raw = readSessionStorage(STORAGE_KEY);
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => {
        return typeof entry[1] === 'string';
      }),
    );
  } catch {
    return {};
  }
}

/** The query string without the keys left out, each kept part exactly as it was written. */
function searchWithoutLeftOutKeys(search: string): string {
  const kept = search
    .split('&')
    .filter((part) => part !== '' && !KEYS_LEFT_OUT.has(decodeURIComponent(part.split('=')[0]!)));
  return kept.length === 0 ? '' : `?${kept.join('&')}`;
}

/** Remembers `href` (a path with its query string) as where the tab of its path was last. */
export function rememberScreenTabAddress(href: string): void {
  const [path = '', search = ''] = href.split('?', 2);
  const address = path + searchWithoutLeftOutKeys(search);
  writeSessionStorage(STORAGE_KEY, JSON.stringify({ ...readAddresses(), [path]: address }));
}

/** Where the tab of `path` goes: the address it was last at, or `path` itself. */
export function screenTabAddress(path: string): string {
  if (path === '/eu') return path;
  return readAddresses()[path] ?? path;
}

const skipped = new Set<string>();

/** The next arrival at `path` opens no screen tab: the app, not the person, is going there. */
export function skipScreenTabFor(path: string): void {
  skipped.add(path);
}

/** Whether the arrival at `path` was marked to open no tab; the mark is used up. */
export function takeScreenTabSkip(path: string): boolean {
  return skipped.delete(path);
}
