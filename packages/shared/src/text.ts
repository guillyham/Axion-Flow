// Free text as Project RR keeps it. Whatever people type or paste, or the Runrun.it import brings
// in, is cleaned the same way before it is saved, so special characters never break saving,
// display, search, sorting, the live channel or the report views:
//
// - Unicode NFC, so "ç" typed as one character and as "c" + a combining cedilla are the same
//   text, and search and uniqueness agree on it.
// - No control characters (NUL, U+0001–U+001F, U+007F–U+009F): they are invisible, PostgreSQL
//   rejects NUL in text, spreadsheets handle them badly, and some are invalid in HTML and XML.
//   Multi-line text keeps tab and newline; CRLF and a lone CR become LF.
// - No lone surrogates (half an emoji, cut by a careless copy): they are not valid UTF-8, so
//   utf8mb4 cannot store them.
// - No zero-width characters or byte order mark at the ends. Inside the text they stay: a
//   zero-width joiner holds emoji like 👨\u200D👩\u200D👧 together.
// - Single-line text is trimmed, and its line breaks and tabs become spaces.
//
// Everything else (emoji, accents, symbols, quotes, `<`, `&`, right-to-left text) is kept as is.
// Escaping for HTML or SQL is not this module's job: React escapes on display and the database
// driver sends values as parameters.
import { z } from 'zod';

/** Control characters every field drops (C0 without tab and line feed, DEL, C1). */
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

/** Half of a surrogate pair with no other half. With the `u` flag, a whole pair never matches. */
const LONE_SURROGATES = /\p{Cs}/gu;

/** CRLF, or a CR alone (old Mac files): both are one line break. */
const CARRIAGE_RETURNS = /\r\n?/g;

/** Zero-width space, non-joiner, joiner, word joiner and the byte order mark. */
const ZERO_WIDTH = '\u200B\u200C\u200D\u2060\uFEFF';
const ZERO_WIDTH_AT_ENDS = new RegExp(`^[${ZERO_WIDTH}]+|[${ZERO_WIDTH}]+$`, 'g');
const SPACE_OR_ZERO_WIDTH_AT_ENDS = new RegExp(`^[\\s${ZERO_WIDTH}]+|[\\s${ZERO_WIDTH}]+$`, 'g');

/** Line breaks (LF, and the Unicode line and paragraph separators) and tabs. */
const LINE_BREAKS_AND_TABS = /[\n\t\u2028\u2029]/g;

/**
 * The parts both kinds of field share. Characters are removed before composing: removing one
 * between a letter and its accent lets them compose, and doing it the other way round would
 * leave a text that changes when it is cleaned again.
 */
function withoutBrokenCharacters(text: string): string {
  return text
    .replace(CARRIAGE_RETURNS, '\n')
    .replace(CONTROL_CHARACTERS, '')
    .replace(LONE_SURROGATES, '');
}

/** A name, title or search as it is kept: one line, trimmed, composed (NFC). */
export function cleanText(text: string): string {
  const oneLine = withoutBrokenCharacters(text).replace(LINE_BREAKS_AND_TABS, ' ');
  return oneLine.replace(SPACE_OR_ZERO_WIDTH_AT_ENDS, '').normalize('NFC');
}

/** A comment or description as it is kept: line breaks as LF, tabs kept, composed (NFC). */
export function cleanMultilineText(text: string): string {
  return withoutBrokenCharacters(text).replace(ZERO_WIDTH_AT_ENDS, '').normalize('NFC');
}

/**
 * The length PostgreSQL checks a `varchar(n)` against: characters (code points), not the UTF-16
 * units JavaScript's `length` counts. "👍🏽" is two characters to PostgreSQL and four units to JS.
 */
export function characterCount(text: string): number {
  let count = 0;
  for (const _character of text) count += 1;
  return count;
}

type Limits = {
  /** The fewest characters after cleaning; 1 by default, so a field cannot be left blank. */
  min?: number;
  /** The most characters after cleaning, as PostgreSQL counts them. */
  max: number;
};

function limitedText(clean: (text: string) => string, { min = 1, max }: Limits) {
  const tooLong = `At most ${max} characters`;
  // `overwrite` keeps the schema a plain string (for the OpenAPI document) while cleaning it;
  // `meta` puts the real limit there, since the check below counts characters, not UTF-16 units.
  return z
    .string()
    .overwrite(clean)
    .min(min)
    .refine((text) => characterCount(text) <= max, tooLong)
    .meta({ maxLength: max });
}

/** A single-line field in a request (names, titles, searches): cleaned, then checked. */
export function textInput(limits: Limits) {
  return limitedText(cleanText, limits);
}

/** A multi-line field in a request (comments, descriptions): cleaned, then checked. */
export function multilineTextInput(limits: Limits) {
  return limitedText(cleanMultilineText, limits);
}

/**
 * Text as search compares it: composed apart (NFD), accent marks dropped, lower case. Used on
 * both sides of every client-side search, so "geracao" finds "Geração". The server gets the
 * same from PostgreSQL's accent- and case-insensitive ICU collation (rr_ci).
 */
export function foldedForSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}

/** Whether every word of the query appears somewhere in the text; an empty query matches all. */
export function matchesEveryWord(text: string, query: string): boolean {
  const words = foldedForSearch(query).split(/\s+/).filter(Boolean);
  const searched = foldedForSearch(text);
  return words.every((word) => searched.includes(word));
}
