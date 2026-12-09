// Regression (owner, 2026-12-09): the board's ⚠ count read every open task's description through
// `column_description_contains`, 1.2 s on a 5,000-task sprint. Migration 0007 made the function
// skip work that cannot change its answer. A column rule both refuses moves and counts blocked
// tasks with it, so its answers must not change: here the old function, as the baseline wrote it,
// and the new one judge the same thousands of made-up descriptions and required texts. How much
// faster it is: column-description-check.load.regression.test.ts.
import fc from 'fast-check';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Db } from './client.js';
import { DESCRIPTION_CHECK_BEFORE } from './description-check-before.js';
import { createTestDb } from './testing.js';

let db: Db;
let drop: () => Promise<void>;

/** Pieces descriptions are made of: tags, entities, every kind of space, words and symbols. */
const PIECES = [
  '<p>',
  '</p>',
  '<P>',
  '</P >',
  '</p>',
  '<b>',
  '</b>',
  '<strong>',
  '</strong>',
  '<br>',
  '<br/>',
  '<BR />',
  '<br\t/>',
  '</li>',
  '<li>',
  '<ul>',
  '</ul>',
  '</h2>',
  '<div class="x">',
  '</div>',
  '<a href="a>b">',
  "<a title='x>y'>",
  '</a>',
  '<img src="x">',
  '<',
  '>',
  '&',
  '&amp;',
  '&AMP;',
  '&nbsp;',
  '&lt;',
  '&gt;',
  '&quot;',
  '&#39;',
  '&#x27;',
  '&apos;',
  '&amp;lt;',
  ' ',
  '  ',
  '\t',
  '\n',
  '\r\n',
  '\f',
  '\u000b',
  ' ',
  'Change',
  'log',
  'Changelog',
  'CHANGELOG',
  'notas',
  'Notas',
  'de',
  'versão',
  'VERSÃO',
  'a',
  'b',
  '"',
  "'",
  'x',
  'y',
  'ção',
];

const NEEDLES = [
  'Changelog',
  'change log',
  'changelog ',
  '  Notas  de versão ',
  'notas de\tversão',
  'de versão',
  'log',
  'a&b',
  'a & b',
  '<b>',
  'a<b',
  '"x"',
  "'",
  'versão',
  'VERSÃO',
  'ção',
  'x y',
  ' ',
  '',
];

const description = fc
  .array(fc.constantFrom(...PIECES), { maxLength: 30 })
  .map((pieces) => pieces.join(''));
const needle = fc.oneof(
  fc.constantFrom(...NEEDLES),
  fc
    .array(fc.constantFrom(...PIECES), { minLength: 1, maxLength: 3 })
    .map((pieces) => pieces.join('')),
);

/** The pairs where the two functions disagree. */
async function disagreements(pairs: [string, string][]) {
  const { rows } = await db.$client.query(
    `select html, needle,
            description_contains_before(html, needle) as before,
            column_description_contains(html, needle) as now
       from unnest($1::text[], $2::text[]) as pair(html, needle)
      where description_contains_before(html, needle)
            is distinct from column_description_contains(html, needle)`,
    [pairs.map((pair) => pair[0]), pairs.map((pair) => pair[1])],
  );
  return rows;
}

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  await db.$client.query(DESCRIPTION_CHECK_BEFORE);
});

afterAll(async () => {
  await drop();
});

test('the faster check answers as the old one for every description and required text', async () => {
  const pairs = fc.sample(fc.tuple(description, needle), { numRuns: 5_000, seed: 20261209 });
  const found = pairs.filter(([html, text]) =>
    html.toLowerCase().includes(text.trim().toLowerCase()),
  );
  // Enough of them find the text, or the comparison says little.
  expect(found.length).toBeGreaterThan(200);
  expect(await disagreements(pairs)).toEqual([]);
});

test('the answers the board relies on: tags, entities and spaces do not hide the text', async () => {
  const cases: [string, string, boolean][] = [
    ['<p>Ver o <b>Change</b>log</p>', 'changelog', true],
    ['<p>Notas</p><p>de   versão</p>', 'notas de versão', true],
    ['<p>Notas de<br/>versão</p>', 'Notas de versão', true],
    ['<a href="changelog">link</a>', 'changelog', false],
    ['Tom &amp; Jerry', 'tom & jerry', true],
    ['&lt;b&gt;', '<b>', true],
    ['<p>sem nada</p>', 'changelog', false],
    [null as unknown as string, 'changelog', false],
    ['<p>changelog</p>', '   ', false],
  ];
  for (const [html, text, expected] of cases) {
    const { rows } = await db.$client.query('select column_description_contains($1, $2) as now', [
      html,
      text,
    ]);
    expect(rows[0].now, `${html} / ${text}`).toBe(expected);
  }
});
