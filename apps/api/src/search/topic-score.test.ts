// How well a found task names the question's topic: where the words appear, whether all of them
// do, and whether as the exact phrase.
import { expect, test } from 'vitest';
import { topicScore } from './topic-score.js';
import { exactWordForms } from './word-forms.js';

const forms = exactWordForms();
const words = ['envio', 'lote'];

test('words in the title weigh more than in the description, and more than in a comment', () => {
  const inTitle = topicScore(
    { title: 'Envio em lote', passage: '', isComment: false },
    words,
    forms,
  );
  const inDescription = topicScore(
    { title: 'Ajustes', passage: 'O envio em lote mudou.', isComment: false },
    words,
    forms,
  );
  const inComment = topicScore(
    { title: 'Ajustes', passage: 'O envio em lote mudou.', isComment: true },
    words,
    forms,
  );
  expect(inTitle).toBeGreaterThan(inDescription);
  expect(inDescription).toBeGreaterThan(inComment);
});

test('naming every word beats naming some, and the exact phrase beats scattered words', () => {
  const some = topicScore({ title: 'Lote de notas', passage: '', isComment: false }, words, forms);
  const all = topicScore(
    { title: 'Lote de notas', passage: 'Mudou o envio.', isComment: false },
    words,
    forms,
  );
  const scattered = topicScore(
    { title: 'Ajustes', passage: 'Envio das notas, uma por lote.', isComment: false },
    ['envio', 'notas', 'lote'],
    forms,
  );
  const phrase = topicScore(
    { title: 'Ajustes', passage: 'O envio das notas em lote.', isComment: false },
    ['envio', 'notas'],
    forms,
  );
  expect(all).toBeGreaterThan(some);
  expect(phrase).toBeGreaterThan(
    topicScore(
      { title: 'Ajustes', passage: 'O envio mudou. As notas também.', isComment: false },
      ['envio', 'notas'],
      forms,
    ),
  );
  expect(scattered).toBeGreaterThan(0);
});

// Regression (owner report 2026-12-14): "RT NF-e - XML (Ajuste)" did not read as its own phrase.
// "NF-e" was read as "nfe", "nf" and "e", and its parts broke the run of question words.
test('a hyphenated word counts once in a phrase, whether the question has the hyphen or not', () => {
  const title = { title: 'RT NF-e - XML (Ajuste)', passage: '', isComment: false };
  const scattered = { title: 'Ajuste do XML da NF-e para o RT', passage: '', isComment: false };
  for (const nfe of ['nf-e', 'nfe']) {
    const question = ['rt', nfe, 'xml', 'ajuste'];
    expect(topicScore(title, question, forms)).toBeGreaterThan(
      topicScore(scattered, question, forms),
    );
  }
});
