// Words people use for the same thing find each other's tasks.
import { expect, test } from 'vitest';
import { synonymsOf } from './synonyms.js';
import { buildWordForms, mentionedWords } from './word-forms.js';

test('a word, or its plural, brings the other words of its group', () => {
  expect(synonymsOf('bug')).toEqual(expect.arrayContaining(['erro', 'falha']));
  expect(synonymsOf('bugs')).toEqual(expect.arrayContaining(['erro', 'falha']));
  expect(synonymsOf('bug')).not.toContain('bug');
  expect(synonymsOf('nota')).toEqual([]);
});

test('a synonym in the text, in any form, counts as mentioning the question word', () => {
  const stems = new Map([
    ['bugs', 'bug'],
    ['falha', 'falh'],
    ['falhas', 'falh'],
  ]);
  const forms = buildWordForms(['bugs'], ['corrigir', 'falhas', 'envio'], stems);
  expect(mentionedWords('Corrigir falhas no envio', ['bugs'], forms)).toEqual(['bugs']);
});
