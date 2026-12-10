import type { SlowLoadsBody } from '@rr/shared';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createSlowLoadReporter, type TimingEntry } from './slowLoads.js';

const ORIGIN = 'https://flow.example.com';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function reporter() {
  const sent: SlowLoadsBody[] = [];
  const slowLoads = createSlowLoadReporter({
    send: async (body) => {
      sent.push(body);
    },
    // 30 s after the page opened.
    now: () => 30_000,
    origin: ORIGIN,
    page: () => '/boards/1',
    inBackground: () => false,
    appBuild: 'test',
  });
  return { sent, slowLoads };
}

/** A board's cards that took 20 s, 15 of them waiting for their turn in the browser. */
function cards(overrides: Partial<TimingEntry> = {}): TimingEntry {
  return {
    entryType: 'resource',
    name: `${ORIGIN}/api/v1/tasks/cards?search=segredo`,
    startTime: 5_000,
    duration: 20_000,
    connectStart: 20_000,
    connectEnd: 20_000,
    domainLookupStart: 20_000,
    requestStart: 20_000,
    responseStart: 24_500,
    responseEnd: 25_000,
    nextHopProtocol: 'h2',
    transferSize: 48_000,
    ...overrides,
  };
}

test('a slow request is reported with where its time went, and never its query', () => {
  const { sent, slowLoads } = reporter();
  slowLoads.notice([cards()]);
  vi.runAllTimers();

  expect(sent).toEqual([
    {
      page: '/boards/1',
      appBuild: 'test',
      inBackground: false,
      loads: [
        {
          kind: 'request',
          path: '/api/v1/tasks/cards',
          startedMsAgo: 25_000,
          ms: 20_000,
          phases: { queued: 15_000, connecting: 0, waiting: 4_500, downloading: 500 },
          protocol: 'h2',
          bytes: 48_000,
        },
      ],
    },
  ]);
});

test('quick loads, other sites and the reports themselves are left out', () => {
  const { sent, slowLoads } = reporter();
  slowLoads.notice([
    cards({ duration: 300 }),
    cards({ name: 'https://fonts.gstatic.com/a.woff2' }),
    cards({ name: `${ORIGIN}/api/v1/slow-loads` }),
  ]);
  vi.runAllTimers();
  expect(sent).toEqual([]);
});

test('a page that froze and a page slow to open are reported as such', () => {
  const { sent, slowLoads } = reporter();
  slowLoads.notice([
    { entryType: 'longtask', name: 'self', startTime: 28_000, duration: 1_500 },
    cards({ entryType: 'navigation', name: `${ORIGIN}/boards/1` }),
  ]);
  vi.runAllTimers();

  expect(sent[0]?.loads).toMatchObject([
    { kind: 'page', path: '/boards/1', ms: 20_000 },
    { kind: 'frozen', path: null, ms: 1_500, phases: null, startedMsAgo: 2_000 },
  ]);
});

test('a burst leaves as one report with the slowest loads', () => {
  const { sent, slowLoads } = reporter();
  for (let call = 0; call < 50; call += 1) slowLoads.notice([cards({ duration: 3_000 + call })]);
  vi.runAllTimers();

  expect(sent).toHaveLength(1);
  expect(sent[0]?.loads).toHaveLength(20);
  expect(sent[0]?.loads[0]?.ms).toBe(3_049);
});

test('a request the browser gave no details of is still reported', () => {
  const { sent, slowLoads } = reporter();
  // A request that failed: the browser leaves every phase at 0.
  slowLoads.notice([
    cards({
      connectStart: 0,
      connectEnd: 0,
      domainLookupStart: 0,
      requestStart: 0,
      responseStart: 0,
      nextHopProtocol: '',
    }),
  ]);
  vi.runAllTimers();
  expect(sent[0]?.loads[0]).toMatchObject({ ms: 20_000, phases: null, protocol: null });
});
