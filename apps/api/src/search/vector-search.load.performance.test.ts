// Vector-only WASM load proof; fake inference by default, real pinned model measured separately.
import { performance } from 'node:perf_hooks';
import { createVectorTestDb } from '@rr/db/vector-testing';
import { parseSearchQuery } from '@rr/shared';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { writeBenchmarkReport } from '../test/benchmark-report.js';
import { seedVectorSearch } from '../test/vector-search-fixture.js';
import type { SearchDatabase } from './index-store.js';
import { fakeEmbedder } from './fake-embedder.js';
import { createMeaningSource } from './meaning-signal.js';
import { createHybridSignal } from './hybrid-signal.js';
import { reindex } from './reindex.js';
let own: Awaited<ReturnType<typeof createVectorTestDb>>;
let signal: ReturnType<typeof createHybridSignal>;
let actor: Awaited<ReturnType<typeof seedVectorSearch>>;
let reindexMs: number;
beforeAll(async () => {
  own = await createVectorTestDb();
  const pg = own.pg;
  const store: SearchDatabase = {
    query: async (text, values) => pg.query(text, values),
    transaction: (run) =>
      pg.transaction((tx) => run({ query: async (text, values) => tx.query(text, values) })),
  };
  actor = await seedVectorSearch(own.db, store, 60000);
  const fake = fakeEmbedder();
  // The fake only removes inference cost from this default load test. Relevance uses real models.
  const embedder = {
    ...fake,
    embed: (texts: string[], kind: 'query' | 'passage') =>
      fake.embed(
        kind === 'query'
          ? texts.map(() => 'Enviar nota fiscal de serviço à prefeitura e tratar rejeições')
          : texts,
        kind,
      ),
  };
  const start = performance.now();
  await reindex(store, embedder, { batchSize: 128 });
  reindexMs = performance.now() - start;
  await pg.exec('ANALYZE');
  signal = createHybridSignal(own.db, createMeaningSource(own.db, embedder));
}, 600_000);
afterAll(async () => own?.close());
test('60000 indexed tasks use HNSW and return visible grouped passages below the 200ms warm p95 target', async () => {
  const samples: number[] = [];
  for (let iteration = 0; iteration < 24; iteration++) {
    const start = performance.now();
    const result = await signal.search(
      actor,
      parseSearchQuery('prefeitura recusou nota de serviço'),
      { limit: 20 },
    );
    expect(result.items.length).toBeGreaterThan(0);
    expect(new Set(result.items.map((row) => row.number)).size).toBe(result.items.length);
    expect(result.items[0]?.excerpt?.text).toBeTruthy();
    if (iteration >= 4) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const result = {
    tasks: 60000,
    engine: 'PGlite PG17/vector0.8 WASM',
    inference: 'deterministic fake',
    reindexMs,
    p50Ms: samples[9],
    p95Ms: samples[18],
  };
  console.log('VECTOR_LOAD ' + JSON.stringify(result));
  await writeBenchmarkReport(
    new URL('../../../../docs/reports/step-7-fake-vector-load.json', import.meta.url),
    result,
  );
  expect(result.p95Ms).toBeLessThan(200);
  const {
    rows: [count],
  } = await own.pg.query<{ count: number }>(
    'SELECT count(*)::integer AS count FROM task_search_state',
  );
  expect(count!.count).toBe(60000);
  const plan = await own.pg.query<{ 'QUERY PLAN': string }>(
    `EXPLAIN SELECT task_id FROM task_search_chunks ORDER BY embedding <=> (SELECT embedding FROM task_search_chunks LIMIT 1) LIMIT 20`,
  );
  expect(plan.rows.map((row) => row['QUERY PLAN']).join(' ')).toContain(
    'task_search_embedding_hnsw',
  );
}, 120_000);
