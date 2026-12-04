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

// Words keep letters, digits and the joiners people type inside names (`.`, `_`, `/`, `'`).
const NOT_PART_OF_A_WORD = /[^\p{L}\p{N}._/']+/gu;

export type SearchTerms = {
  /** The task number when the whole query is one (`58877` or `#58877`), else null. */
  taskNumber: number | null;
  /** The words to find, as typed, each at least `SEARCH_WORD_MIN` characters. */
  words: string[];
};

/** Splits what was typed into a task number and the words to look for. */
export function parseSearchQuery(query: string): SearchTerms {
  const trimmed = query.trim().slice(0, SEARCH_QUERY_MAX);
  const numberMatch = TASK_NUMBER_PATTERN.exec(trimmed);
  const taskNumber = numberMatch ? Number(numberMatch[1]) : null;
  const words = trimmed
    .split(/\s+/)
    .map((word) => word.replace(NOT_PART_OF_A_WORD, ''))
    .filter((word) => [...word].length >= SEARCH_WORD_MIN);
  return { taskNumber: taskNumber !== null && taskNumber > 0 ? taskNumber : null, words };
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
  // Fold character by character, remembering where each folded character came from, so a match
  // in the folded text maps back to the original even when folding changes lengths.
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

  const found: HighlightRange[] = [];
  for (const word of words.map(foldForSearch).filter((word) => word !== '')) {
    let at = folded.indexOf(word);
    while (at !== -1) {
      found.push({ start: originalIndexOf[at]!, end: originalIndexOf[at + word.length]! });
      at = folded.indexOf(word, at + word.length);
    }
  }
  return mergeRanges(found);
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
