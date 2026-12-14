// The same 60k synthetic fixture measures search and the first board load before/after the port.
import { boards, boardStages, tasks } from '@rr/db';
import { newId, positionBetween } from '@rr/shared';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { writeBenchmarkReport } from '../test/benchmark-report.js';
import { buildTestApp, seedCompany, loginAs, type TestApp } from '../test/helpers.js';
let t: TestApp;
let cookie: string;
let boardId: string;
let stageId: string;
beforeAll(async () => {
  t = await buildTestApp();
  const { admin } = await seedCompany(t.db);
  cookie = await loginAs(t.app, admin);
  boardId = newId();
  stageId = newId();
  await t.db
    .insert(boards)
    .values({ id: boardId, companyId: admin.companyId, name: 'Synthetic benchmark' });
  await t.db
    .insert(boardStages)
    .values({ id: stageId, boardId, companyId: admin.companyId, name: 'Backlog', position: 'a0' });
  let position: string | null = null;
  for (let start = 0; start < 60000; start += 500) {
    const rows = Array.from({ length: 500 }, (_, offset) => {
      position = positionBetween(position, null);
      const number = start + offset + 1;
      return {
        id: newId(),
        companyId: admin.companyId,
        number,
        boardId,
        stageId,
        position,
        title:
          number % 97 === 0
            ? `Implementar login SSO ${number}`
            : `Integração de pagamentos ${number}`,
        description:
          number % 113 === 0
            ? '<p>Conciliação de pagamentos Pix e autenticação federada.</p>'
            : '<p>Descrição sintética de trabalho do produto.</p>',
      };
    });
    await t.db.insert(tasks).values(rows);
  }
  // A server's autovacuum analyzes a table after a bulk load like this one; without it the planner
  // has no row counts and picks plans no real installation would.
  await t.db.$client.query('VACUUM (ANALYZE) tasks');
}, 180000);
afterAll(async () => t?.close());
test('search and board first-page latency at exactly 60000 synthetic tasks', async () => {
  const request = (path: string) =>
    t.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } });
  const measure = async (paths: string[]) => {
    const samples: number[] = [];
    for (let iteration = 0; iteration < 22; iteration++) {
      const start = performance.now();
      const responses = await Promise.all(paths.map(request));
      for (const response of responses) expect(response.statusCode).toBe(200);
      if (iteration >= 2) samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    return { p50Ms: samples[9], p95Ms: samples[18], samples: samples.length };
  };
  const result = {
    tasks: 60000,
    search: await measure(['/search/tasks?q=login%20sso&limit=20']),
    // The worst cases for the title ranking: a word in nearly every title, and a whole title typed
    // as it is written, which ranks its exact and phrase matches before the other title matches.
    searchCommonWord: await measure(['/search?q=pagamentos']),
    searchWholeTitle: await measure([
      `/search?q=${encodeURIComponent('Implementar login SSO 970')}`,
    ]),
    board: await measure([
      `/boards/${boardId}`,
      `/boards/${boardId}/task-counts`,
      `/tasks?boardId=${boardId}&stageId=${stageId}&limit=30`,
    ]),
  };
  console.log(`DATABASE_PORT_BENCHMARK ${JSON.stringify(result)}`);
  // Regression: the first board page read and sorted all 60000 rows (the id tie-break's
  // collation kept the stage index from giving the order), and the column counts and the board's
  // "stages that hold tasks" read every row too. With the right indexes each reads a few pages.
  expect(result.board.p95Ms).toBeLessThan(100);
  // Ranking a title typed whole first must read the matching titles once (titleRank): a version
  // that read them again for each rank took 340-490 ms here for the word in nearly every title.
  // Measured 2026-12-14 on a dev machine: 103 ms before the ranking, about 150 ms with it.
  expect(result.searchCommonWord.p95Ms).toBeLessThan(300);
  expect(result.searchWholeTitle.p95Ms).toBeLessThan(100);
  const engine = process.env.RR_BENCHMARK_ENGINE;
  if (engine === 'mysql' || engine === 'postgresql')
    await writeBenchmarkReport(
      new URL(`../../../../docs/reports/step-6-${engine}-timings.json`, import.meta.url),
      result,
    );
}, 120000);
