// Stored Portuguese/simple vectors retain stopwords; trigram indexes preserve substring matches.
// Among the titles the words found, a title typed whole, then one holding the phrase typed, ranks
// first (titleRank).
import { tasks } from '@rr/db';
import { and, or, sql, type SQL } from 'drizzle-orm';
import { foldForSearch, isNumberWord } from '@rr/shared';
import { containsWord } from './contains-word.js';

/** One spelling of a word in the field: its stems, its folded word, or part of the text. */
function hasSpelling(field: 'title' | 'description', spelling: string): SQL {
  const vector = sql`${tasks}.${sql.identifier(field + '_search')}`;
  const inText = containsWord(sql`${tasks}.${sql.identifier(field + '_folded')}`, spelling);
  // A number has no stems, and its place in the text decides (containsWord).
  if (isNumberWord(spelling)) return inText;
  return or(
    sql`${vector} @@ (plainto_tsquery('rr_portuguese', ${spelling}) || plainto_tsquery('simple', ${spelling}))`,
    inText,
  )!;
}

/**
 * A word typed with a hyphen ("NF-e") is found as written and joined ("NFe"): people write the
 * same acronym both ways, and before the hyphen was kept the joined spelling was the one searched.
 */
function spellingsOf(word: string): string[] {
  const folded = foldForSearch(word);
  const joined = folded.replaceAll('-', '');
  return joined === folded ? [folded] : [folded, joined];
}

export function fullTextCondition(
  field: 'title' | 'description',
  words: string[],
): SQL | undefined {
  return and(
    ...words.map((word) =>
      or(...spellingsOf(word).map((spelling) => hasSpelling(field, spelling))),
    ),
  );
}

/**
 * A phrase (`searchPhrase` in @rr/shared: folded, a-z and 0-9 words one space apart) as a regular
 * expression over the stored folded title: its words in order with anything else between them.
 * That reads the title the way `searchPhrase` reads what was typed without rewriting every title.
 * The folded column is in the C collation, so the class is a-z and 0-9, as in `searchPhrase`; its
 * words need no escaping.
 */
const NOT_A_PHRASE_CHARACTER = '[^a-z0-9]';
function phrasePattern(phrase: string): string {
  return phrase.split(' ').join(`${NOT_A_PHRASE_CHARACTER}+`);
}

/**
 * How closely a title that has every word matches the phrase typed, lower first: 0 the title is
 * the phrase, punctuation aside ("RT NF-e - XML (Ajuste)"); 1 the title holds it ("ajuste do xml"
 * in "Implementar ajuste do XML da NFCom"); 2 the words are elsewhere in it.
 *
 * An ordering, not a filter, so the title search reads its matches once. Every title the words
 * found is tested, so each test counts: a phrase of one word skips "holds it", which for one word
 * is the word match itself, and a word in nearly every title stays within the speed test's reach
 * (database-port.load.regression.test.ts).
 */
export function titleRank(phrase: string): SQL<number> {
  if (phrase === '') return sql<number>`2::integer`;
  const titleFolded = sql`${tasks}.${sql.identifier('title_folded')}`;
  const words = phrasePattern(phrase);
  const exact = `^${NOT_A_PHRASE_CHARACTER}*${words}${NOT_A_PHRASE_CHARACTER}*$`;
  if (!phrase.includes(' ')) {
    return sql<number>`(case when ${titleFolded} ~ ${exact} then 0 else 2 end)`;
  }
  return sql<number>`(case when ${titleFolded} ~ ${exact} then 0
    when ${titleFolded} ~ ${words} then 1 else 2 end)`;
}
