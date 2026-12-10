// Guards the worker's throughput on an import backlog while the search loop runs the model
// (production, 2026-12-09: 140,000 imported events waited; the outbox dispatched about 1,000 an hour
// because inference held the event loop, and live events waited behind it).
//
// The worker's real loops run against native PostgreSQL: the dispatcher with every handler, and the
// search loop on its embedding thread. The model is a stand-in that holds its thread for 200 ms
// per call, as the real one does for a few passages; the vector stand-in lets the search loop take
// its inference path on PostgreSQL without pgvector (import-backlog.ts).
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { fakeEmbedder } from '@rr/api/src/search/fake-embedder.js';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createThreadEmbedder } from './embedding-thread.js';
import { createHandlers } from './handlers.js';
import { runDispatcher, type DispatcherLogger } from './outbox.js';
import { runSearchIndex } from './search-index.js';
import { seedImportBacklog, useVectorStandIn, type ImportBacklog } from './test/import-backlog.js';

const TASKS = 1000;
/** Measured 2026-12-09 on a dev machine: about 500 a second without inference, 100 with it. */
const MIN_IMPORT_EVENTS_PER_SECOND = 40;
const MAX_LIVE_LATENCY_MS = 3000;

let own: Awaited<ReturnType<typeof createTestDb>>;
let backlog: ImportBacklog;
const quiet: DispatcherLogger = { info() {}, warn() {}, error() {} };

beforeAll(async () => {
  own = await createTestDb();
  backlog = await seedImportBacklog(own.db, { tasks: TASKS });
  await useVectorStandIn(own.db);
}, 300_000);
afterAll(async () => own?.drop());

async function undispatchedImports(): Promise<number> {
  const { rows } = await own.db.$client.query<{ count: number }>(
    `SELECT count(*)::integer AS count FROM events WHERE dispatched_at IS NULL AND actor_type='importer'`,
  );
  return rows[0]!.count;
}

/** Writes a person's live event and resolves with the milliseconds until it was dispatched. */
async function liveEventLatency(): Promise<number> {
  const id = newId();
  const written = performance.now();
  await own.db.$client.query(
    `INSERT INTO events(id,company_id,type,entity_type,entity_id,actor_type,actor_id,payload,occurred_at)
     VALUES ($1,$2,'client.created','client',$3,'user',$4,'{}'::jsonb,now())`,
    [id, backlog.companyId, newId(), backlog.authorId],
  );
  for (;;) {
    const { rows } = await own.db.$client.query(
      'SELECT 1 FROM events WHERE id=$1 AND dispatched_at IS NOT NULL',
      [id],
    );
    if (rows.length) return performance.now() - written;
    await delay(20);
  }
}

test(`a ${TASKS}-task import backlog drains while the model runs, and live events do not wait for it`, async () => {
  const stop = new AbortController();
  const embedder = createThreadEmbedder({
    module: './test/busy-embedder.js',
    factory: 'createBusyEmbedder',
    options: { busyMs: 200 },
    model: fakeEmbedder().model,
  });
  const lag = monitorEventLoopDelay({ resolution: 10 });
  const worker = Promise.all([
    runSearchIndex({ db: own.db, signal: stop.signal, logger: quiet, embedder }),
    runDispatcher({
      db: own.db,
      handlers: createHandlers({
        logger: quiet,
        db: own.db,
        files: { removeFile: async () => {} } as never,
      }),
      signal: stop.signal,
      logger: quiet,
    }),
  ]);

  const started = performance.now();
  lag.enable();
  const liveLatencies: number[] = [];
  while ((await undispatchedImports()) > 0 && performance.now() - started < 240_000) {
    liveLatencies.push(await liveEventLatency());
    await delay(500);
  }
  const seconds = (performance.now() - started) / 1000;
  lag.disable();
  stop.abort();
  await worker;

  const result = {
    events: backlog.totalEvents,
    seconds: Math.round(seconds),
    importEventsPerSecond: Math.round(backlog.totalEvents / seconds),
    liveMaxMs: Math.round(Math.max(...liveLatencies)),
    loopLagP99Ms: Math.round(lag.percentile(99) / 1e6),
  };
  console.log('WORKER_THROUGHPUT ' + JSON.stringify(result));
  expect(await undispatchedImports()).toBe(0);
  expect(result.importEventsPerSecond).toBeGreaterThanOrEqual(MIN_IMPORT_EVENTS_PER_SECOND);
  expect(result.liveMaxMs).toBeLessThan(MAX_LIVE_LATENCY_MS);
  expect(result.loopLagP99Ms).toBeLessThan(200);
}, 300_000);
