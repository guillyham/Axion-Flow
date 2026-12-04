// Portuguese question normalization and excerpts stay deterministic and do not need a model.
import { expect, test } from 'vitest';
import { parseQuestion } from './question.js';
import { descriptionExcerpt } from './excerpt.js';
test('questions discard conversational words, preserve meaningful terms and prioritize task numbers', () => {
  expect(parseQuestion('Quando foi implementado o login por SSO?')).toEqual({
    taskNumber: null,
    words: ['implement', 'login', 'sso'],
  });
  expect(parseQuestion('Quem trabalhou na tarefa #64189?').taskNumber).toBe(64189);
  expect(parseQuestion('mostre a tarefa 64189').taskNumber).toBe(64189);
  expect(parseQuestion('login sem senha').words).toContain('sem');
  expect(parseQuestion('LOGIN login sso SSO').words).toEqual(['login', 'sso']);
  expect(parseQuestion('quando foi?').words).toEqual([]);
});
test('the excerpt selects a matching passage, decodes entities, removes markup and supplies valid highlight ranges', () => {
  const html = `<p>${'Introdução sem relação. '.repeat(100)}</p><p>Login SSO &amp; autenticação federada 🚀</p>`;
  const excerpt = descriptionExcerpt(html, ['login', 'sso']);
  expect(excerpt.text).toContain('Login SSO & autenticação');
  expect(excerpt.text).not.toContain('<p>');
  expect(excerpt.text.length).toBeLessThanOrEqual(430);
  expect(
    excerpt.highlights.map((range) => excerpt.text.slice(range.start, range.end).toLowerCase()),
  ).toEqual(['login', 'sso']);
});
test('malformed entities and non-visible script text never break or pollute an excerpt', () => {
  const excerpt = descriptionExcerpt(
    '<p>Valor &#x110000; &amp; teste</p><script>segredo invisível</script>',
    ['teste'],
  );
  expect(excerpt.text).toContain('teste');
  expect(excerpt.text).not.toContain('segredo invisível');
});
