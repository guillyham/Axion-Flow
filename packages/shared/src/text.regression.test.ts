// Regression: text people type or paste, or the Runrun.it import brings in, must never break
// saving, display, search or sorting. These are the kinds of text that break such things.
import { describe, expect, test } from 'vitest';
import { cleanMultilineText, cleanText, foldedForSearch, textInput } from './text.js';

describe('text that passes through unchanged', () => {
  const unchanged = [
    ['emoji with a skin tone', 'Aprovado 👍🏽'],
    ['a family emoji held together by zero-width joiners', 'Equipe 👨\u200D👩\u200D👧'],
    ['Portuguese accents', 'Ajuste na geração de e-mails'],
    ['right-to-left text', 'שלום עולם مرحبا'],
    ['an SQL injection attempt', "'; DROP TABLE tasks; --"],
    ['HTML', '<script>alert("x")</script> & <b>'],
    ['quotes and symbols', '“aspas” ‘simples’ « » © ® ™ € ½ → ✓'],
    ['a backslash and percent signs', 'C:\\pasta\\100% _feito_'],
  ] as const;

  test.each(unchanged)('%s', (_kind, text) => {
    expect(cleanText(text)).toBe(text);
    expect(cleanMultilineText(text)).toBe(text);
  });
});

describe('text that is cleaned', () => {
  test('a decomposed accent is composed, so both spellings are the same text', () => {
    const decomposed = 'geração'.normalize('NFD');
    expect(decomposed).not.toBe('geração');
    expect(cleanText(decomposed)).toBe('geração');
  });

  test('NUL and other control characters are removed', () => {
    expect(cleanText('Rel\u0000atório\u0007\u001B\u007F\u0085')).toBe('Relatório');
  });

  test('in a single line, line breaks and tabs become spaces so words do not run together', () => {
    expect(cleanText('Primeira linha\r\nsegunda\tterceira')).toBe(
      'Primeira linha segunda terceira',
    );
  });

  test('in several lines, CRLF and a lone CR become LF and tabs stay', () => {
    expect(cleanMultilineText('um\r\ndois\rtrês\n\tquatro')).toBe('um\ndois\ntrês\n\tquatro');
  });

  test('zero-width characters and a byte order mark at the ends are removed', () => {
    expect(cleanText('\uFEFF\u200BTítulo\u200D\u2060')).toBe('Título');
    expect(cleanMultilineText('\uFEFFComentário\u200B')).toBe('Comentário');
  });

  test('a lone surrogate (half an emoji, cut by a careless copy) is removed', () => {
    expect(cleanText('ok \uD83D')).toBe('ok');
    expect(cleanText('\uDC4D ok')).toBe('ok');
  });

  test('a 10,000-character text is cleaned whole and kept to its limit', () => {
    const long = 'á'.normalize('NFD').repeat(10_000);
    expect(cleanText(long)).toBe('á'.repeat(10_000));
    expect(textInput({ max: 10_000 }).safeParse(long).success).toBe(true);
    expect(textInput({ max: 9_999 }).safeParse(long).success).toBe(false);
  });

  test('search folding finds an accented word typed without accents', () => {
    expect(foldedForSearch('GERAÇÃO')).toBe(foldedForSearch('geracao'));
    expect(foldedForSearch('Ação 👍🏽')).toBe('acao 👍🏽');
  });
});
