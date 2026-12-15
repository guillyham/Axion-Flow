// Whether a folded text (lower case, no accents) holds a word somebody typed, as SQL. One rule for
// titles and descriptions (full-text-condition.ts) and for passages (indexed-passages.ts).
import { foldForSearch, isNumberWord } from '@rr/shared';
import { sql, type SQL } from 'drizzle-orm';

/**
 * A word counts anywhere, inside another one too ("ajuste" in "reajuste"). A number counts only
 * where a number starts with it, zeros before it aside: 64290 in "#64290" and in "000064290", not
 * in "164290" (owner, 2026-12-15). `wordMatches` in @rr/shared highlights by the same rule.
 * LIKE comes with the number's test too, so the column's trigram index still answers it.
 */
export function containsWord(foldedColumn: SQL, word: string): SQL {
  const folded = foldForSearch(word);
  const pattern = '%' + folded.replace(/[\\%_]/g, '\\$&') + '%';
  if (!isNumberWord(folded)) return sql`${foldedColumn} LIKE ${pattern}`;
  const startsWithIt = `(^|[^0-9])0*${folded}`;
  return sql`(${foldedColumn} LIKE ${pattern} AND ${foldedColumn} ~ ${startsWithIt})`;
}
