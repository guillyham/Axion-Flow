// Opt-in, synthetic Portuguese evidence only; downloads model weights, never sends input text.
import { performance } from 'node:perf_hooks';
import { writeFile, mkdir, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  createLocalEmbedder,
  E5_MODEL,
  ALTERNATIVE_MODEL,
} from '../apps/api/src/search/embedding.js';
import { documents, queries } from '../apps/api/src/test/portuguese-search-fixture.js';
const cosine = (a: number[], b: number[]) =>
  a.reduce((sum, value, index) => sum + value * b[index]!, 0);
async function bytes(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    total += entry.isDirectory() ? await bytes(path) : (await stat(path)).size;
  }
  return total;
}
const modelsDir = resolve(process.env.RR_MODELS_DIR ?? '.data/models');
const results = [];
for (const model of [E5_MODEL, ALTERNATIVE_MODEL]) {
  const embedder = createLocalEmbedder({ model, modelsDir });
  const start = performance.now(),
    passages = await embedder.embed(documents, 'passage'),
    loadAndPassagesMs = performance.now() - start;
  const latencies: number[] = [];
  const rankings = [];
  for (const [expected, query] of queries.entries()) {
    const started = performance.now(),
      [vector] = await embedder.embed([query], 'query');
    latencies.push(performance.now() - started);
    const ranked = passages
      .map((passage, index) => ({ index, score: cosine(vector!, passage) }))
      .sort((a, b) => b.score - a.score);
    rankings.push({
      query,
      expected,
      rank: ranked.findIndex((row) => row.index === expected) + 1,
      top: ranked.slice(0, 3),
    });
  }
  results.push({
    model,
    loadAndPassagesMs,
    queryLatencyMs: latencies,
    top1: rankings.filter((row) => row.rank === 1).length,
    reciprocalRank: rankings.reduce((sum, row) => sum + 1 / row.rank, 0) / queries.length,
    rankings,
  });
  console.log(JSON.stringify(results.at(-1)));
  await embedder.close?.();
}
await mkdir('docs/reports', { recursive: true });
const report = { modelCacheBytes: await bytes(modelsDir), results };
await writeFile('docs/reports/step-7-model-quality.json', JSON.stringify(report, null, 2) + '\n');
