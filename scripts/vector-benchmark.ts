// Explicit synthetic benchmark: PGlite+real pgvector, pinned local model, 60k tasks by default.
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createVectorTestDb } from '@rr/db/vector-testing';
import { seedVectorSearch } from '../apps/api/src/test/vector-search-fixture.js';
import type { SearchDatabase } from '../apps/api/src/search/index-store.js';
import { createLocalEmbedder } from '../apps/api/src/search/embedding.js';
import { createMeaningSource } from '../apps/api/src/search/meaning-signal.js';
import { createHybridSignal } from '../apps/api/src/search/hybrid-signal.js';
import { createFullTextSignal } from '../apps/api/src/search/full-text-signal.js';
import { reindex } from '../apps/api/src/search/reindex.js';
import { parseSearchQuery } from '../packages/shared/src/index.js';
const test = await createVectorTestDb(),
  pg = test.pg;
const store: SearchDatabase = {
  query: async (text, values) => pg.query(text, values),
  transaction: (run) =>
    pg.transaction((tx) => run({ query: async (text, values) => tx.query(text, values) })),
};
const embedder = createLocalEmbedder();
try {
  const count = Number(process.env.RR_VECTOR_BENCHMARK_TASKS ?? 60000);
  const start = performance.now(),
    actor = await seedVectorSearch(test.db, store, count),
    seedMs = performance.now() - start;
  console.log(`SEEDED ${count} in ${seedMs.toFixed(0)}ms`);
  const indexing = performance.now();
  let last = 0;
  await reindex(store, embedder, {
    batchSize: 64,
    onProgress: (message) => {
      if (performance.now() - last > 10000) {
        console.log(message);
        last = performance.now();
      }
    },
  });
  const reindexMs = performance.now() - indexing;
  await pg.exec('ANALYZE');
  const hybrid = createHybridSignal(test.db, createMeaningSource(test.db, embedder)),
    text = createFullTextSignal(test.db);
  const measure = async (signal: typeof hybrid) => {
    const samples: number[] = [];
    for (let iteration = 0; iteration < 24; iteration++) {
      const start = performance.now();
      await signal.search(
        actor,
        parseSearchQuery(
          iteration % 2
            ? 'entrar com a conta da empresa sem outra senha'
            : 'prefeitura recusou nota de serviço',
        ),
        { limit: 20 },
      );
      if (iteration >= 4) samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    return { p50Ms: samples[9], p95Ms: samples[18], samples: samples.length };
  };
  const {
    rows: [chunks],
  } = await pg.query<{ count: number }>(
    'SELECT count(*)::integer AS count FROM task_search_chunks',
  );
  const result = {
    engine: 'PGlite PostgreSQL 17.5 / pgvector 0.8.0 (WASM, vector-only proof)',
    tasks: count,
    chunks: chunks!.count,
    seedMs,
    reindexMs,
    model: embedder.model,
    hybrid: await measure(hybrid),
    textOnly: await measure(text),
  };
  console.log(JSON.stringify(result));
  await writeFile(
    'docs/reports/step-7-vector-timings.json',
    JSON.stringify(result, null, 2) + '\n',
  );
} finally {
  await embedder.close?.();
  await test.close();
}
