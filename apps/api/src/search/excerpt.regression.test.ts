// Regression (owner, 2026-12-14: full searches took 2-5 s on production). Each result's excerpt
// tried up to 100 windows of its passage and folded every window again to score it; a short word
// such as "no" matches nearly everywhere, so every excerpt took the 100 windows: 7 ms each, 1.5 s
// for a page of 200. The text is now folded once and the windows scored from the match positions.
import { expect, test } from 'vitest';
import { plainTextExcerpt } from './indexed-excerpt.js';

const FILLER =
  'Ajustar a tela de cadastro para que o campo de observações aceite textos longos sem cortar. ';

test('the excerpt is the window that names the most words, with them highlighted', () => {
  const passage =
    FILLER.repeat(6) +
    'A integração Workforce devolve erro no retorno quando o anexo é grande. ' +
    FILLER.repeat(6);

  const excerpt = plainTextExcerpt(passage, ['workforce', 'retorno', 'anexo']);

  expect(excerpt.text).toContain('Workforce devolve erro no retorno quando o anexo');
  const highlighted = excerpt.highlights.map((range) => excerpt.text.slice(range.start, range.end));
  expect(highlighted).toEqual(expect.arrayContaining(['Workforce', 'retorno', 'anexo']));
});

test('accents and case still count when choosing the window', () => {
  const passage = FILLER.repeat(8) + 'Revisão da INTEGRAÇÃO com o serviço. ' + FILLER.repeat(8);

  const excerpt = plainTextExcerpt(passage, ['revisao', 'integracao']);

  expect(excerpt.text).toContain('Revisão da INTEGRAÇÃO');
});

test('a page of 200 excerpts with a word found everywhere takes well under a second', () => {
  const passage = (FILLER + 'O erro no retorno do serviço workforce. ').repeat(12).slice(0, 1500);
  const words = ['workforce', 'erro', 'no', 'retorno'];
  plainTextExcerpt(passage, words);

  const started = performance.now();
  for (let page = 0; page < 200; page += 1) plainTextExcerpt(passage, words);
  const elapsed = performance.now() - started;

  // 1,500 ms before the fix on a developer machine; about 1,900 ms of a production search.
  expect(elapsed).toBeLessThan(400);
});
