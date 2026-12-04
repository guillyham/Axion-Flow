// Whether a text mentions a question word, the way a person would read it. Text search already
// finds "Cancelar nota" for "notas canceladas" (PostgreSQL's Portuguese stemmer, rr_portuguese);
// deciding which found tasks and sentences actually name the topic must agree with it, so the
// same stemmer is asked for the stems here. Words are compared whole: "iss" is not in "issue".
import type { Db } from '@rr/db';
import { foldForSearch } from '@rr/shared';
import { sql } from 'drizzle-orm';
import { synonymsOf } from './synonyms.js';

/** Question words this long also match the longer words they start ("implement…"). */
const PREFIX_MIN = 5;
/** Bounds one stem lookup: a list answer reads at most a few hundred short passages. */
const TOKENS_MAX = 20_000;

export type WordForms = {
  /** The text words, folded, that count as this question word beyond its own spelling. */
  tokensFor: (word: string) => ReadonlySet<string>;
};

/** A question word as it is compared: folded, without hyphens ("NFS-e" → "nfse"). */
function keyOf(word: string): string {
  return foldForSearch(word).replaceAll('-', '');
}

/** The text's words, folded; a hyphenated word counts joined and as its parts. */
export function textTokens(text: string): string[] {
  const pieces = foldForSearch(text).split(/[^\p{L}\p{N}-]+/u);
  return pieces.flatMap((piece) => {
    const parts = piece.split('-').filter(Boolean);
    if (parts.length <= 1) return parts;
    return [parts.join(''), ...parts];
  });
}

/** Only each word's own spelling: for callers without a database at hand. */
export function exactWordForms(): WordForms {
  const none: ReadonlySet<string> = new Set();
  return { tokensFor: () => none };
}

/**
 * Groups the text words sharing a stem with a question word or one of its synonyms (synonyms.ts);
 * `stems` maps folded words to stems.
 */
export function buildWordForms(
  words: string[],
  tokens: string[],
  stems: ReadonlyMap<string, string | null>,
): WordForms {
  const byWord = new Map<string, Set<string>>();
  for (const word of words) {
    const key = keyOf(word);
    const spellings = [key, ...synonymsOf(key)];
    const wordStems = new Set(spellings.map((spelling) => stems.get(spelling)).filter(Boolean));
    const sameStem = tokens.filter((token) => wordStems.has(stems.get(token)));
    byWord.set(key, new Set([...spellings, ...sameStem]));
  }
  const none: ReadonlySet<string> = new Set();
  return { tokensFor: (word) => byWord.get(keyOf(word)) ?? none };
}

/** Asks PostgreSQL for the Portuguese stems of the question words and of the texts' words. */
export async function loadWordForms(db: Db, words: string[], texts: string[]): Promise<WordForms> {
  if (!words.length) return exactWordForms();
  const keys = words.map(keyOf);
  const spellings = [...keys, ...keys.flatMap(synonymsOf)];
  const tokens = [...new Set([...spellings, ...texts.flatMap(textTokens)])].slice(0, TOKENS_MAX);
  // The same dictionary rr_portuguese applies after unaccent; tokens are already folded.
  const result = await db.execute<{ token: string; stem: string | null }>(sql`
    select value as token, (ts_lexize('portuguese_stem', value))[1] as stem
    from jsonb_array_elements_text(${JSON.stringify(tokens)}::jsonb) as value
  `);
  const stems = new Map(result.rows.map((row) => [row.token, row.stem]));
  return buildWordForms(words, tokens, stems);
}

function isFormOf(token: string, word: string, forms: WordForms): boolean {
  const key = keyOf(word);
  if (token === key) return true;
  if (key.length >= PREFIX_MIN && token.startsWith(key)) return true;
  return forms.tokensFor(word).has(token);
}

/** The question words the text mentions, in question order. */
export function mentionedWords(text: string, words: string[], forms: WordForms): string[] {
  const tokens = textTokens(text);
  return words.filter((word) => tokens.some((token) => isFormOf(token, word, forms)));
}

/** The text's own words that mention a question word, for highlighting them. */
export function mentioningTokens(text: string, words: string[], forms: WordForms): string[] {
  const tokens = new Set(textTokens(text));
  return [...tokens].filter((token) => words.some((word) => isFormOf(token, word, forms)));
}
