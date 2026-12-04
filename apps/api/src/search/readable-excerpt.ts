// A short excerpt a person can read in a history answer. Task descriptions often paste JSON, XML
// paths and code mid-sentence; the excerpt keeps the prose sentences around the question's words
// and leaves the pasted code out, unless the question itself is about code.
import { highlightRanges, type AskExcerpt } from '@rr/shared';
import { hyphenVariants } from './question-intent.js';
import { exactWordForms, mentionedWords, mentioningTokens, type WordForms } from './word-forms.js';

const EXCERPT_LENGTH = 320;
/** Share of code-looking tokens above which a sentence counts as pasted code. */
const CODE_SHARE_LIMIT = 0.3;
/** Question words that say the person is asking about the code itself. */
const CODE_TOPICS = new Set(['json', 'xml', 'payload', 'codigo', 'sql', 'script', 'endpoint']);

export type Sentence = { text: string; isCode: boolean; matchCount: number };

/** Splits at sentence ends, list dashes, "==" headings and around `{…}` / `[…]` blocks. */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?;])\s+|\s+(?=- )|\s*={2,}\s*|\s+(?=[{[])|(?<=[}\]])\s+/u)
    .map((piece) => piece.trim())
    .filter((piece) => piece !== '');
}

function looksLikeCode(token: string): boolean {
  if (/[{}[\]<>=|\\`]/.test(token)) return true; // braces, tags, assignments
  if (/^"|":?$/.test(token)) return true; // JSON keys and quoted values
  if ((token.match(/\//g) ?? []).length >= 2) return true; // paths such as /DPS/infDPS
  if (/\w\(/.test(token)) return true; // calls and column types: int(3), enum('N','S')
  if (/\p{Ll}\p{Lu}/u.test(token)) return true; // camelCase identifiers
  if (/\w[._]\w/.test(token) && !/^\d+([.,]\d+)*$/.test(token)) return true; // a.b, snake_case
  return /^[^\p{L}\p{N}]+$/u.test(token) && token !== '-'; // stray symbols
}

function codeShare(sentence: string): number {
  const tokens = sentence.split(/\s+/);
  return tokens.filter(looksLikeCode).length / tokens.length;
}

/**
 * A pasted path or expression often has no full stop after it. Two or more code-looking tokens
 * in a row become a piece of their own, so the prose next to them is not dragged along.
 */
function splitAtCodeRuns(sentence: string): string[] {
  const pieces: string[][] = [];
  let current: string[] = [];
  let run: string[] = [];
  const closeRun = () => {
    if (run.length >= 2) {
      if (current.length) pieces.push(current);
      pieces.push(run);
      current = [];
    } else {
      current.push(...run);
    }
    run = [];
  };
  for (const token of sentence.split(/\s+/)) {
    if (looksLikeCode(token)) {
      run.push(token);
      continue;
    }
    closeRun();
    current.push(token);
  }
  closeRun();
  if (current.length) pieces.push(current);
  return pieces.map((piece) => piece.join(' '));
}

/** Whether the question is about code, so pasted code may be quoted. */
export function isAboutCode(words: string[]): boolean {
  return words.some((word) => CODE_TOPICS.has(word) || /[/_.]/.test(word));
}

/** The text's sentences, each marked as code or prose, with how many of the words it names. */
export function readSentences(
  text: string,
  words: string[],
  forms: WordForms = exactWordForms(),
): Sentence[] {
  return splitSentences(text)
    .flatMap(splitAtCodeRuns)
    .map((sentence) => ({
      text: sentence,
      isCode: codeShare(sentence) > CODE_SHARE_LIMIT,
      matchCount: mentionedWords(sentence, words, forms).length,
    }));
}

/**
 * The text's prose without its pasted code, for the meaning model: JSON and XML paths say little
 * about what a task is about and dilute its passage's meaning. Text that is only code stays whole,
 * so every passage still has something to embed.
 */
export function withoutPastedCode(text: string): string {
  const prose = readSentences(text, []).filter((sentence) => !sentence.isCode);
  if (!prose.length) return text;
  return prose.map((sentence) => sentence.text).join(' ');
}

/** The sentence to start from: the readable one naming most question words, else the first. */
function anchorIndex(sentences: Sentence[], allowCode: boolean): number {
  let best = -1;
  for (const [index, sentence] of sentences.entries()) {
    if (sentence.isCode && !allowCode) continue;
    if (best === -1 || sentence.matchCount > sentences[best]!.matchCount) best = index;
  }
  return best === -1 ? 0 : best;
}

/** Cuts a sentence longer than the excerpt so the first match stays in view, at word bounds. */
function fitLongSentence(
  sentence: string,
  words: string[],
): { text: string; cutStart: boolean; cutEnd: boolean } {
  const firstMatch = highlightRanges(sentence, words)[0]?.start ?? 0;
  let start = 0;
  if (firstMatch > EXCERPT_LENGTH - 80) {
    start = sentence.lastIndexOf(' ', firstMatch - 80) + 1;
  }
  let end = start + EXCERPT_LENGTH;
  if (end < sentence.length) end = sentence.lastIndexOf(' ', end);
  return {
    text: sentence.slice(start, end).trim(),
    cutStart: start > 0,
    cutEnd: end < sentence.length,
  };
}

export function readableExcerpt(
  text: string,
  words: string[],
  forms: WordForms = exactWordForms(),
): AskExcerpt {
  const highlightWords = [...words, ...words.flatMap(hyphenVariants)];
  const sentences = readSentences(text, highlightWords, forms);
  if (!sentences.length) return { text: '', highlights: [] };
  const allowCode = isAboutCode(words);
  const anchor = anchorIndex(sentences, allowCode);
  const first = fitLongSentence(sentences[anchor]!.text, highlightWords);
  let excerpt = first.text;
  let next = anchor + 1;
  // Read on while the following sentences are prose and fit.
  while (next < sentences.length) {
    const sentence = sentences[next]!;
    if (sentence.isCode && !allowCode) break;
    if (excerpt.length + sentence.text.length + 1 > EXCERPT_LENGTH) break;
    excerpt += ` ${sentence.text}`;
    next += 1;
  }
  const leftBefore = anchor > 0 || first.cutStart;
  const leftAfter = next < sentences.length || first.cutEnd;
  // After a full stop the ellipsis stands apart: "nacional. …", not "nacional.…".
  const after = /[.!?;:]$/.test(excerpt) ? ' …' : '…';
  const result = `${leftBefore ? '…' : ''}${excerpt}${leftAfter ? after : ''}`;
  const shownForms = mentioningTokens(result, highlightWords, forms);
  return { text: result, highlights: highlightRanges(result, [...highlightWords, ...shownForms]) };
}
