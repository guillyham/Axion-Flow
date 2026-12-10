import { setTimeout as wait } from 'node:timers/promises';
import Fastify from 'fastify';
import { afterEach, expect, test } from 'vitest';
import { watchForLag, type LagWatchOptions } from './lag-watch.js';
import type { LagEntry } from './lag-log.js';
import type { ServerReading } from './server-reading.js';

const calm: ServerReading = {
  eventLoopMs: 12,
  poolWaiting: 0,
  poolBusy: 1,
  cpuHeldBackMs: 0,
  hostCpuPressure: 1,
  memoryMb: 300,
};

/** The request the last watched app started to answer. */
let running: string | null = null;
const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

async function watchedApp(options: Partial<LagWatchOptions> = {}) {
  running = null;
  const entries: LagEntry[] = [];
  const app = Fastify();
  const watch = watchForLag(app, {
    write: (entry) => entries.push(entry),
    read: async () => calm,
    runningQueries: async () => [],
    slowRequestMs: 50,
    // The tests take the samples themselves.
    sampleEveryMs: null,
    ...options,
  });
  app.get('/tasks/:number', async (request) => {
    running = request.url;
    const { wait: ms } = request.query as { wait?: string };
    await wait(Number(ms ?? 0));
    return {};
  });
  closing.push(() => app.close());
  await app.ready();
  return { app, entries, watch };
}

test('a slow request is logged with its route and path, never its query', async () => {
  const { app, entries } = await watchedApp();
  await app.inject('/tasks/64285?wait=80&search=segredo');

  expect(entries).toEqual([
    {
      kind: 'slow_request',
      method: 'GET',
      route: '/tasks/:number',
      path: '/tasks/64285',
      status: 200,
      ms: expect.any(Number),
      userId: null,
      alsoRunning: 0,
    },
  ]);
  expect(JSON.stringify(entries)).not.toContain('segredo');
});

test('a quick request logs nothing', async () => {
  const { app, entries } = await watchedApp();
  await app.inject('/tasks/1');
  expect(entries).toEqual([]);
});

test('a calm server logs nothing when sampled', async () => {
  const { watch, entries } = await watchedApp();
  await watch.sample();
  expect(entries).toEqual([]);
});

test('a strained server is logged with why, the reading and what the database was running', async () => {
  const strained = { ...calm, eventLoopMs: 900, poolWaiting: 6, cpuHeldBackMs: 2500 };
  const { watch, entries } = await watchedApp({
    read: async () => strained,
    runningQueries: async () => [{ seconds: 9, waitingFor: null, query: 'select 1' }],
  });
  await watch.sample();

  expect(entries).toEqual([
    {
      kind: 'server_strain',
      reasons: ['event_loop', 'database_queue', 'cpu_limit'],
      ...strained,
      requestsRunning: [],
      queries: [{ seconds: 9, waitingFor: null, query: 'select 1' }],
    },
  ]);
});

test('a request still running past the limit is logged while it runs', async () => {
  const { app, watch, entries } = await watchedApp();
  const answer = app.inject('/tasks/7?wait=200');
  await wait(100);
  await watch.sample();
  expect(entries).toMatchObject([
    {
      kind: 'server_strain',
      reasons: ['slow_request'],
      requestsRunning: [{ method: 'GET', path: '/tasks/7', ms: expect.any(Number) }],
    },
  ]);
  await answer;
});

test('a browser that gives up waiting is logged, and its request no longer counts as running', async () => {
  const { app, watch, entries } = await watchedApp();
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const browser = new AbortController();
  const answer = fetch(`${address}/tasks/9?wait=2000`, { signal: browser.signal }).catch(() => {});
  // Gives up only once the server has been at it past the limit, however busy this machine is.
  await expect.poll(() => running).toBe('/tasks/9?wait=2000');
  await wait(100);
  browser.abort();
  await answer;
  await expect
    .poll(() => entries, { timeout: 5000 })
    .toMatchObject([{ kind: 'abandoned_request', path: '/tasks/9' }]);

  await watch.sample();
  expect(entries).toHaveLength(1);
});

test('a failing reading never throws', async () => {
  const { watch, entries } = await watchedApp({
    read: async () => {
      throw new Error('no such file');
    },
  });
  await watch.sample();
  expect(entries).toEqual([]);
});
