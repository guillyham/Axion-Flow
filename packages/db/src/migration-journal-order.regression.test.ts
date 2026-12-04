// Regression (owner, 2026-12-03): after the cross-board merge, Automações › Criar em outro quadro
// answered 500 on the dev installation because `board_automations` did not exist. 0009 and 0010
// had journal times earlier than 0008's, and Drizzle's migrator only applies a migration whose
// time is later than the last one the database already has, so an installed database skipped
// them silently. Fresh test databases apply everything, which is why no other test noticed.
// Every migration must therefore carry a later journal time than the one before it.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { retiredChainEnd } from './retired-chain.js';

type JournalEntry = { idx: number; tag: string; when: number };

const journal = JSON.parse(
  readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8'),
) as { entries: JournalEntry[] };

test('every migration is dated later than the one before it, so installed databases apply it', () => {
  const outOfOrder: string[] = [];

  for (let index = 1; index < journal.entries.length; index += 1) {
    const previous = journal.entries[index - 1]!;
    const current = journal.entries[index]!;
    if (current.when <= previous.when) {
      outOfOrder.push(
        `${current.tag} (${current.when}) is not after ${previous.tag} (${previous.when})`,
      );
    }
  }

  expect(outOfOrder).toEqual([]);
});

// Databases created before the 2026-12-04 squash recorded the retired chain, whose last migration
// carries this time. The baseline carries it too, so those databases skip the baseline, and every
// later migration, dated after it, reaches them as it reaches new ones.
test('the baseline is dated like the retired chain’s last migration', () => {
  expect(journal.entries[0]!.tag).toBe('0000_baseline');
  expect(journal.entries[0]!.when).toBe(retiredChainEnd());
});

test('journal entries are numbered in file order', () => {
  const indexes = journal.entries.map((entry) => entry.idx);

  expect(indexes).toEqual(journal.entries.map((_, position) => position));
});
