// Load: migration 0008's description check against the one the baseline wrote, on long
// descriptions like a busy board's (owner request 2026-12-09; docs/reports/2026-12-09-board-load.md).
// The board's ⚠ count runs it on every open task. Both run on the same database one after the
// other, so a busy machine slows both; the new one must stay at least 1.5 times faster. It prints
// what it measured. That both give the same answers: column-description-check.regression.test.ts.
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Db } from './client.js';
import { DESCRIPTION_CHECK_BEFORE } from './description-check-before.js';
import { createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  await db.$client.query(DESCRIPTION_CHECK_BEFORE);
});

afterAll(async () => {
  await drop();
});

test('a long description is checked faster than before', async () => {
  const paragraph =
    '<p>Contexto da tarefa com detalhes do pedido, critérios de aceite e observações do ' +
    'cliente. Ver também o histórico de conversas anteriores.</p>\n';
  const html = paragraph.repeat(14) + '<ul>' + '<li>Passo a verificar</li>'.repeat(12) + '</ul>';
  await db.$client.query(
    `create temp table descriptions as
       select $1::text || n::text as html from generate_series(1, 1500) as n`,
    [html],
  );
  const fastest = async (fn: string) => {
    let best = Number.POSITIVE_INFINITY;
    for (let attempt = 0; attempt < 3; attempt++) {
      const startedAt = performance.now();
      await db.$client.query(
        `select count(*) from descriptions where not ${fn}(html, 'Changelog')`,
      );
      best = Math.min(best, performance.now() - startedAt);
    }
    return best;
  };
  const before = await fastest('description_contains_before');
  const now = await fastest('column_description_contains');
  process.stdout
    .write(`description check on 1,500 long descriptions: ${Math.round(before)} ms before, ${Math.round(now)} ms now
`);
  expect(now * 1.5).toBeLessThan(before);
});
