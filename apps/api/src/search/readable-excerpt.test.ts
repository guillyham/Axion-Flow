// History excerpts read as prose: pasted JSON, XML paths and code stay out unless asked about.
import { expect, test } from 'vitest';
import { noisyDescription } from '../test/portuguese-search-fixture.js';
import { readableExcerpt, withoutPastedCode } from './readable-excerpt.js';

function highlighted(excerpt: { text: string; highlights: { start: number; end: number }[] }) {
  return excerpt.highlights.map((range) => excerpt.text.slice(range.start, range.end));
}

test('the excerpt skips JSON and XML paths and keeps the prose sentence that matches', () => {
  const excerpt = readableExcerpt(noisyDescription, ['portal']);
  expect(excerpt.text).toContain(
    'a nota aparece no portal da prefeitura com o texto complementar.',
  );
  expect(excerpt.text).not.toContain('"apiErrorCode"');
  expect(excerpt.text).not.toContain('/DPS/infDPS');
  expect(highlighted(excerpt)).toEqual(['portal']);
});

test('the excerpt starts at a sentence boundary and marks the text it left out', () => {
  const text = `${'Primeira frase sem relação com o assunto. '.repeat(20)}O envio em lote respeita o limite da prefeitura. Outra frase.`;
  const excerpt = readableExcerpt(text, ['lote']);
  expect(excerpt.text.startsWith('…O envio em lote')).toBe(true);
  expect(excerpt.text.length).toBeLessThanOrEqual(330);
});

test('a question about the code may still see the code', () => {
  const excerpt = readableExcerpt(noisyDescription, ['json', 'apierrorcode']);
  expect(excerpt.text).toContain('apiErrorCode');
});

test('with no matching prose the excerpt opens the description instead of a code block', () => {
  const excerpt = readableExcerpt(noisyDescription, ['inexistente']);
  expect(excerpt.text).toBe(
    'Contexto: a nota fiscal de serviço precisa enviar as informações complementares. …',
  );
  expect(excerpt.text).not.toContain('{');
});

test('a long sentence is cut at a word boundary near the match', () => {
  const text = `Introdução ${'palavra '.repeat(120)}importante no fim ${'resto '.repeat(40)}.`;
  const excerpt = readableExcerpt(text, ['importante']);
  expect(excerpt.text).toContain('importante');
  expect(excerpt.text.length).toBeLessThanOrEqual(330);
  expect(excerpt.text).toMatch(/^…\S/);
});

test('hyphenated spellings are highlighted for the unhyphenated question word', () => {
  const excerpt = readableExcerpt('Envio da NFS-e ao padrão nacional.', ['nfse']);
  expect(highlighted(excerpt)).toEqual(['NFS-e']);
});

test('text for the meaning model keeps the prose and leaves pasted code out', () => {
  const prose = withoutPastedCode(noisyDescription);
  expect(prose).toContain('a nota aparece no portal da prefeitura com o texto complementar.');
  expect(prose).not.toContain('{');
  expect(prose).not.toContain('/DPS/infDPS');
  expect(withoutPastedCode('{ "only": "code" }')).toBe('{ "only": "code" }');
});
