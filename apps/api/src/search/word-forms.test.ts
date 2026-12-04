// Whether a text mentions a question word: whole words, any spelling of a hyphenated acronym,
// longer words by their start, and other forms of the same word by their Portuguese stem.
import { expect, test } from 'vitest';
import { buildWordForms, exactWordForms, mentionedWords, textTokens } from './word-forms.js';

test('a text is read as whole words, hyphenated words also joined', () => {
  expect(textTokens('Envio da NFS-e: "apiErrorCode"')).toEqual([
    'envio',
    'da',
    'nfse',
    'nfs',
    'e',
    'apierrorcode',
  ]);
});

test('a short word matches whole words only, never the inside of another word', () => {
  const forms = exactWordForms();
  expect(mentionedWords('Corrigir o issue do portal', ['iss'], forms)).toEqual([]);
  expect(mentionedWords('Cálculo do ISS na nota', ['iss'], forms)).toEqual(['iss']);
  expect(mentionedWords('Atualizar a data', ['ata'], forms)).toEqual([]);
});

test('"nfse" matches "NFS-e", and a long word matches the words it starts', () => {
  const forms = exactWordForms();
  expect(mentionedWords('Envio da NFS-e de serviço', ['nfse'], forms)).toEqual(['nfse']);
  expect(mentionedWords('Implementação do login', ['implement'], forms)).toEqual(['implement']);
});

test('another form of the word, by its stem, counts as mentioning it', () => {
  const stems = new Map([
    ['notas', 'not'],
    ['nota', 'not'],
    ['canceladas', 'cancel'],
    ['cancelar', 'cancel'],
  ]);
  const forms = buildWordForms(['notas', 'canceladas'], ['cancelar', 'nota', 'emitida'], stems);
  expect(mentionedWords('Cancelar nota emitida', ['notas', 'canceladas'], forms)).toEqual([
    'notas',
    'canceladas',
  ]);
  expect([...forms.tokensFor('canceladas')]).toEqual(['canceladas', 'cancelar']);
});
