// Where each screen tab was last (screen-tabs/screenTabs.ts). Only a tab's path is stored on the
// server; its filters, in the query string, change often and would write an event each time, so
// the full address is kept here, for this browser tab (sessionStorage, like the board's place in
// board/boardScroll.ts), with how far the screen was scrolled when the person left it. Clicking
// the tab goes back to that address and that scroll. On another machine a tab opens at its
// screen's own address, at its top.
// The task window over a screen (`?task=`) is left out, so a tab never reopens a window closed long
// ago; Eu remembers its own view (eu/euViewMemory), so its tab always goes to plain `/eu`.
// Also the mark of the app's own moves (the landing after sign-in, where closing a tab goes): it
// rides in the history entry they make (`NO_SCREEN_TAB`), and an arrival carrying it opens no
// screen tab (screen-tabs/useScreenTabRecorder.ts). In the entry, it cannot be used up by an
// effect that runs twice, nor outlive a move that was redirected elsewhere.
import { readSessionStorage, writeSessionStorage } from '../browserStorage.js';
import { isScrollPositions, type ScrollPositions } from '../components/pageScroll.js';

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** The app, not the person, went here: the screen opens no tab of its own. */
    noScreenTab?: boolean;
  }
}

/** The history state of a move the app makes by itself: it opens no screen tab. */
export const NO_SCREEN_TAB = { noScreenTab: true } as const;

const STORAGE_KEY = 'rr.screenTabAddresses';
const SCROLL_STORAGE_KEY = 'rr.screenTabScroll';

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

type StoredScrolls = Record<string, ScrollPositions>;

function readScrolls(): StoredScrolls {
  const raw = readSessionStorage(SCROLL_STORAGE_KEY);
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, ScrollPositions] =>
        isScrollPositions(entry[1]),
      ),
    );
  } catch {
    return {};
  }
}

/** Remembers how far the screen at `path` was scrolled as the person left it. */
export function rememberScreenTabScroll(path: string, positions: ScrollPositions): void {
  writeSessionStorage(SCROLL_STORAGE_KEY, JSON.stringify({ ...readScrolls(), [path]: positions }));
}

/** How far the screen at `path` was scrolled when the person last left it; {} for its top. */
export function screenTabScroll(path: string): ScrollPositions {
  return readScrolls()[path] ?? {};
}
