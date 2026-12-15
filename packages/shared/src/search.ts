// What "Buscar em tudo" (the top bar's global search) understands in what a person typed: a task
// number (`58877`, `#58877`) and the words to look for. Shared by the API, which turns the words
// into a PostgreSQL text-search predicate, and the web app, which highlights them in the results.
//
// Matching ignores case and accents ("alteracao" finds "Alteração"). The API uses ICU/unaccent; here `foldForSearch` does the same for highlighting.

/** The longest query the search accepts; longer text is not a search, it is a paste. */
export const SEARCH_QUERY_MAX = 200;

/**
 * The global-search UI retains its two-character minimum; Portuguese/simple vectors also
 * preserve short words such as "de" and trigram fallback handles partial matches.
 */
export const SEARCH_WORD_MIN = 2;

const TASK_NUMBER_PATTERN = /^#?\s*(\d{1,9})$/;

// Words keep letters, digits and the joiners people type inside names (`.`, `_`, `/`, `'`, `-`).
// The hyphen stays so "NF-e" is searched as written; a lone "-" between words is not a word.
const NOT_PART_OF_A_WORD = /[^\p{L}\p{N}._/'-]+/gu;
const HYPHENS_AT_THE_ENDS = /^-+|-+$/g;

export type SearchTerms = {
  /** The task number when the whole query is one (`58877` or `#58877`), else null. */
  taskNumber: number | null;
  /** The words to find, as typed, each at least `SEARCH_WORD_MIN` characters. */
  words: string[];
  /**
   * The whole query as one phrase (`searchPhrase`), so a title typed whole, or a phrase of it,
   * ranks first. Absent when the words were not typed as one text (history questions); see
   * `phraseOf`.
   */
  phrase?: string;
};

/** Splits what was typed into a task number and the words to look for. */
export function parseSearchQuery(query: string): SearchTerms {
  const trimmed = query.trim().slice(0, SEARCH_QUERY_MAX);
  const numberMatch = TASK_NUMBER_PATTERN.exec(trimmed);
  const taskNumber = numberMatch ? Number(numberMatch[1]) : null;
  const words = trimmed
    .split(/\s+/)
    .map((word) => word.replace(NOT_PART_OF_A_WORD, '').replace(HYPHENS_AT_THE_ENDS, ''))
    .filter((word) => [...word].length >= SEARCH_WORD_MIN);
  return {
    taskNumber: taskNumber !== null && taskNumber > 0 ? taskNumber : null,
    words,
    phrase: searchPhrase(trimmed),
  };
}

/**
 * Text as a phrase is compared: folded, and only its letters and digits, one space apart.
 * "RT NF-e - XML (Ajuste)" → "rt nf e xml ajuste", so the title typed whole matches however its
 * punctuation was typed. The API compares titles the same way in SQL (full-text-condition.ts);
 * both keep a-z and 0-9 only, since the stored folded title is compared in the C collation.
 */
export function searchPhrase(text: string): string {
  return foldForSearch(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The phrase of the terms: the query typed, else the words in the order given. */
export function phraseOf(terms: SearchTerms): string {
  return terms.phrase ?? searchPhrase(terms.words.join(' '));
}

/** One character without its case and accents: `Ç` → `c`. */
function foldCharacter(character: string): string {
  return character.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The text without case and accents, as the search compares it: `Alteração` → `alteracao`. */
export function foldForSearch(text: string): string {
  return [...text].map(foldCharacter).join('');
}

/** A stretch of text to highlight: from `start` up to, not including, `end` (UTF-16 indexes). */
export type HighlightRange = { start: number; end: number };

/**
 * Where the words appear in the text, ignoring case and accents, for highlighting. Ranges are
 * in the original text, sorted, and never overlap (touching or overlapping matches are merged).
 */
export function highlightRanges(text: string, words: string[]): HighlightRange[] {
  const folded = foldWithPositions(text);
  const found = words.flatMap((word) => wordMatches(folded, word));
  return mergeRanges(found);
}

/** Text folded for search, and for each folded character where it came from in the text. */
export type FoldedText = { folded: string; originalIndexOf: number[] };

/**
 * Folds character by character, remembering where each folded character came from, so a match in
 * the folded text maps back to the original even when folding changes lengths. Fold a text once
 * and look for every word in it (`wordMatches`): folding is the costly part.
 */
export function foldWithPositions(text: string): FoldedText {
  let folded = '';
  const originalIndexOf: number[] = [];
  let originalIndex = 0;
  for (const character of text) {
    const foldedCharacter = foldCharacter(character);
    for (let i = 0; i < foldedCharacter.length; i += 1) originalIndexOf.push(originalIndex);
    folded += foldedCharacter;
    originalIndex += character.length;
  }
  originalIndexOf.push(text.length);
  return { folded, originalIndexOf };
}

/** Whether a typed word is a number, which a text holds only where a number starts with it. */
export function isNumberWord(word: string): boolean {
  return /^[0-9]+$/.test(word);
}

/**
 * Whether a number starts at `at`, zeros before it aside: at 64290 in "#64290" and in
 * "000064290", not in "164290" (owner, 2026-12-15: searching a task's number listed tasks with
 * those digits in the middle of another). The API asks the same in SQL (full-text-condition.ts).
 */
function startsANumber(folded: string, at: number): boolean {
  let before = at - 1;
  while (folded[before] === '0') before -= 1;
  return !/[0-9]/.test(folded[before] ?? '');
}

/**
 * Every place the word occurs in the folded text, as ranges of the original text. A number counts
 * only where a number starts (`startsANumber`).
 */
export function wordMatches(text: FoldedText, word: string): HighlightRange[] {
  const foldedWord = foldForSearch(word);
  if (foldedWord === '') return [];
  const isNumber = isNumberWord(foldedWord);
  const matches: HighlightRange[] = [];
  let at = text.folded.indexOf(foldedWord);
  while (at !== -1) {
    if (!isNumber || startsANumber(text.folded, at)) {
      matches.push({
        start: text.originalIndexOf[at]!,
        end: text.originalIndexOf[at + foldedWord.length]!,
      });
    }
    at = text.folded.indexOf(foldedWord, at + foldedWord.length);
  }
  return matches;
}

function mergeRanges(ranges: HighlightRange[]): HighlightRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged: HighlightRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
      continue;
    }
    merged.push({ ...range });
  }
  return merged;
}
