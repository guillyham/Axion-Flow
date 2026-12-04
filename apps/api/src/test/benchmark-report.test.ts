// Benchmark tests must not rewrite committed files unless someone asks for a fresh report.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { tempDirForThisTest } from '@rr/db/temp-dirs-vitest';
import { writeBenchmarkReport } from './benchmark-report.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

test('a benchmark run leaves the report file alone by default', async () => {
  const report = join(await tempDirForThisTest('benchmark-report'), 'timings.json');

  await writeBenchmarkReport(report, { p95Ms: 12 });

  expect(existsSync(report)).toBe(false);
});

test('RR_WRITE_REPORTS=true writes the report as formatted JSON', async () => {
  vi.stubEnv('RR_WRITE_REPORTS', 'true');
  const report = join(await tempDirForThisTest('benchmark-report'), 'timings.json');

  await writeBenchmarkReport(report, { p95Ms: 12 });

  expect(await readFile(report, 'utf8')).toBe('{\n  "p95Ms": 12\n}\n');
});
