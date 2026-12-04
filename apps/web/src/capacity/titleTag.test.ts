// The leading "[REVISÃO]" kind of tag in a suggestion's title, shown as a chip (owner, 2026-12-03).
import { tagTone, titleTag } from './titleTag.js';

test('a leading bracket tag becomes a chip in sentence case and leaves the rest as the title', () => {
  expect(titleTag('[REVISÃO] 52980 - Implementar melhoria no envio de lembretes')).toEqual({
    tag: 'Revisão',
    title: '52980 - Implementar melhoria no envio de lembretes',
  });
  expect(titleTag('[TESTE]64170 - Parte 4')).toEqual({ tag: 'Teste', title: '64170 - Parte 4' });
});

test('a title without a leading tag stays as it is', () => {
  expect(titleTag('Implementar melhorias nos painéis - Parte 11')).toEqual({
    tag: null,
    title: 'Implementar melhorias nos painéis - Parte 11',
  });
  expect(titleTag('Ajuste [urgente] no login')).toEqual({
    tag: null,
    title: 'Ajuste [urgente] no login',
  });
});

test('an empty or overlong bracket, or a tag with nothing after it, is not a tag', () => {
  expect(titleTag('[] sem nome').tag).toBeNull();
  expect(titleTag('[ISTO NÃO É UMA ETIQUETA CURTA DE VERDADE] título').tag).toBeNull();
  expect(titleTag('[REVISÃO]')).toEqual({ tag: null, title: '[REVISÃO]' });
});

test('the same tag always gets the same tone, whatever its case', () => {
  expect(tagTone('Revisão')).toBe(tagTone('REVISÃO'));
  expect(tagTone('Teste')).toBeGreaterThanOrEqual(0);
  expect(tagTone('Teste')).toBeLessThan(4);
});
