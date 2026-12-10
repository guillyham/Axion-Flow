// Tells the server which loads people felt as slow (`POST /api/v1/slow-loads`,
// packages/shared/src/schemas/slow-load.ts), so a lag can be traced later: was it the server, the
// connection, a queue inside the browser, or the page itself?
//
// The browser already times everything it loads; this only listens, and does nothing until
// something is slow. Slow loads are gathered for a few seconds and leave as one report. Sending
// uses `fetch` directly, never `api.ts`, and swallows its own failure: nobody may notice it.
import {
  PAGE_FROZEN_MS,
  SLOW_LOAD_MS,
  SLOW_LOADS_PER_REPORT,
  type SlowLoad,
  type SlowLoadsBody,
} from '@rr/shared';
import { APP_BUILD } from '../errors/reporter.js';

/** How long slow loads are gathered before they are sent together. */
const GATHER_MS = 10_000;
const REPORT_PATH = '/api/v1/slow-loads';
const DAY_MS = 24 * 60 * 60_000;

/** What is used of the browser's own timing entries (times in ms since the page opened). */
export type TimingEntry = Pick<PerformanceEntry, 'entryType' | 'name' | 'startTime' | 'duration'> &
  Partial<
    Pick<
      PerformanceResourceTiming,
      | 'domainLookupStart'
      | 'connectStart'
      | 'connectEnd'
      | 'requestStart'
      | 'responseStart'
      | 'responseEnd'
      | 'nextHopProtocol'
      | 'transferSize'
    >
  >;

export type SlowLoadReporterOptions = {
  send: (body: SlowLoadsBody) => Promise<void>;
  /** Milliseconds since the page opened. */
  now: () => number;
  origin: string;
  page: () => string;
  inBackground: () => boolean;
  appBuild: string | null;
};

export type SlowLoadReporter = { notice(entries: readonly TimingEntry[]): void };

/** Whole milliseconds within what the server accepts. */
function milliseconds(value: number): number {
  return Math.min(DAY_MS, Math.max(0, Math.round(value)));
}

/** Where the load's time went; null when the browser does not say (a request that failed). */
function phasesOf(entry: TimingEntry): SlowLoad['phases'] {
  const { domainLookupStart = 0, connectEnd = 0, requestStart = 0 } = entry;
  const { responseStart = 0, responseEnd = 0 } = entry;
  if (requestStart === 0 || responseStart === 0) return null;
  const connecting = Math.max(0, connectEnd - domainLookupStart);
  return {
    queued: milliseconds(requestStart - entry.startTime - connecting),
    connecting: milliseconds(connecting),
    waiting: milliseconds(responseStart - requestStart),
    downloading: milliseconds(responseEnd - responseStart),
  };
}

export function createSlowLoadReporter(options: SlowLoadReporterOptions): SlowLoadReporter {
  let gathered: { startTime: number; load: Omit<SlowLoad, 'startedMsAgo'> }[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  function slowLoadOf(entry: TimingEntry): Omit<SlowLoad, 'startedMsAgo'> | null {
    const ms = milliseconds(entry.duration);
    if (entry.entryType === 'longtask') {
      if (ms < PAGE_FROZEN_MS) return null;
      return { kind: 'frozen', path: null, ms, phases: null, protocol: null, bytes: null };
    }
    if (ms < SLOW_LOAD_MS) return null;
    const url = new URL(entry.name, options.origin);
    if (url.origin !== options.origin || url.pathname === REPORT_PATH) return null;
    return {
      kind: entry.entryType === 'navigation' ? 'page' : 'request',
      path: url.pathname.slice(0, 1000),
      ms,
      phases: phasesOf(entry),
      protocol: entry.nextHopProtocol?.slice(0, 20) || null,
      bytes: entry.transferSize ?? null,
    };
  }

  function sendGathered(): void {
    timer = null;
    const now = options.now();
    const loads = gathered
      .sort((a, b) => b.load.ms - a.load.ms)
      .slice(0, SLOW_LOADS_PER_REPORT)
      .map(({ startTime, load }) => ({ ...load, startedMsAgo: milliseconds(now - startTime) }));
    gathered = [];
    options
      .send({
        page: options.page().slice(0, 1000),
        appBuild: options.appBuild?.slice(0, 100) ?? null,
        inBackground: options.inBackground(),
        loads,
      })
      .catch(() => undefined);
  }

  return {
    notice(entries) {
      for (const entry of entries) {
        const load = slowLoadOf(entry);
        if (load !== null) gathered.push({ startTime: entry.startTime, load });
      }
      if (gathered.length > 0 && timer === null) timer = setTimeout(sendGathered, GATHER_MS);
    },
  };
}

async function sendWithFetch(body: SlowLoadsBody): Promise<void> {
  await fetch(REPORT_PATH, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    keepalive: true,
  });
}

/** Starts listening: call once, when the app starts. A browser without the timings does nothing. */
export function installSlowLoadReports(): void {
  if (typeof PerformanceObserver === 'undefined') return;
  const reporter = createSlowLoadReporter({
    send: sendWithFetch,
    now: () => performance.now(),
    origin: window.location.origin,
    page: () => window.location.pathname,
    inBackground: () => document.visibilityState === 'hidden',
    appBuild: APP_BUILD,
  });
  const observer = new PerformanceObserver((list) =>
    reporter.notice(list.getEntries() as unknown as TimingEntry[]),
  );
  for (const type of ['resource', 'navigation', 'longtask']) {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
    // `buffered`: also what loaded before this ran, the app's own files among them.
    observer.observe({ type, buffered: true });
  }
}
