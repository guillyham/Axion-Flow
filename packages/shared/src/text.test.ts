import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  characterCount,
  cleanMultilineText,
  cleanText,
  foldedForSearch,
  matchesEveryWord,
  multilineTextInput,
  textInput,
} from './text.js';

/**
 * A character people can see or type into a single line: a letter, mark, number, punctuation,
 * symbol or ordinary space, never a control, format, surrogate or line/paragraph separator.
 */
const PRINTABLE = /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]$/u;
const printableCharacter = fc
  .string({ unit: 'grapheme-composite', minLength: 1, maxLength: 1 })
  .filter((text) => [...text].every((character) => PRINTABLE.test(character)));
const printableText = fc
  .array(printableCharacter, { maxLength: 40 })
  .map((parts) => parts.join(''));
const anyText = fc.string({ unit: 'binary', maxLength: 60 });

describe('cleaning is safe to repeat', () => {
  test('cleaning a cleaned single-line text changes nothing', () => {
    fc.assert(fc.property(anyText, (text) => cleanText(cleanText(text)) === cleanText(text)));
  });

  test('cleaning a cleaned multi-line text changes nothing', () => {
    fc.assert(
      fc.property(
        anyText,
        (text) => cleanMultilineText(cleanMultilineText(text)) === cleanMultilineText(text),
      ),
    );
  });

  test('a cleaned text has no control characters and no lone surrogates', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        const clean = cleanMultilineText(text);
        return !/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]|\p{Cs}/u.test(clean);
      }),
    );
  });
});

describe('cleaning keeps what people typed', () => {
  test('printable text, already composed and without spaces at the ends, comes out unchanged', () => {
    fc.assert(
      fc.property(printableText, (typed) => {
        const text = typed.normalize('NFC').trim();
        return cleanText(text) === text && cleanMultilineText(text) === text;
      }),
    );
  });

  test('every printable character survives, only composed', () => {
    fc.assert(
      fc.property(printableText, (text) => cleanMultilineText(text) === text.normalize('NFC')),
    );
  });
});

describe('search folding', () => {
  test('folding ignores case and accents, and repeating it changes nothing', () => {
    fc.assert(
      fc.property(
        anyText,
        (text) => foldedForSearch(foldedForSearch(text)) === foldedForSearch(text),
      ),
    );
    expect(foldedForSearch('Ajuste na GERAÇÃO de E-mails')).toBe('ajuste na geracao de e-mails');
  });

  test('a decomposed and a composed accent fold the same', () => {
    expect(foldedForSearch('ç')).toBe(foldedForSearch('ç'));
  });

  test('every word of the query must appear, in any order', () => {
    expect(matchesEveryWord('Ajuste na geração de e-mails', 'mail GERACAO')).toBe(true);
    expect(matchesEveryWord('Ajuste na geração de e-mails', 'geracao boleto')).toBe(false);
    expect(matchesEveryWord('Qualquer coisa', '   ')).toBe(true);
  });
});

describe('the zod inputs', () => {
  test('a single-line input cleans, then checks the limit in characters as PostgreSQL counts them', () => {
    const title = textInput({ max: 3 });

    expect(title.parse('  👍🏽a ')).toBe('👍🏽a');
    expect(title.safeParse('👍🏽👍🏽').success).toBe(false);
    expect(characterCount('👍🏽👍🏽')).toBe(4);
  });

  test('a single-line input refuses text that is only spaces and invisible characters', () => {
    expect(textInput({ max: 10 }).safeParse(' \u200B\u0000 ').success).toBe(false);
  });

  test('an optional single-line input may be empty', () => {
    expect(textInput({ min: 0, max: 10 }).parse(' \u0000 ')).toBe('');
  });

  test('a multi-line input keeps its line breaks and tabs', () => {
    expect(multilineTextInput({ max: 50 }).parse('a\r\n\tb\rc')).toBe('a\n\tb\nc');
  });

  test('the request schema says the limit in characters', () => {
    const schema = textInput({ max: 500 }).toJSONSchema();
    expect(schema).toMatchObject({ type: 'string', minLength: 1, maxLength: 500 });
  });
});
