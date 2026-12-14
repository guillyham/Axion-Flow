// Follow-up titles must not accumulate the title prefixes of earlier tasks, and (bug 2026-12-14,
// owner) a type without a Sigla takes its tag from its kind of work, as Runrun.it named them:
// imported types have no Sigla, so "Testar funcionalidade - médio" made "[TESTAR FUNCIONALIDADE -
// MÉDIO] …" where "[TESTE] …" was meant.
import { expect, test } from 'vitest';
import { followupTitle } from './chain.js';

test('a follow-up of a prefixed task has one prefix and one main-task reference', () => {
  expect(
    followupTitle(
      { name: 'Teste', shortName: 'TESTAR FUNCIONALIDADE - MÉDIO', workKind: null },
      {
        number: 64186,
        title:
          '[TESTAR FUNCIONALIDADE - MÉDIO] 64186 - [TESTAR FUNCIONALIDADE - MÉDIO] 64186 - teste',
      },
    ),
  ).toBe('[TESTAR FUNCIONALIDADE - MÉDIO] 64186 - teste');
});

test('a test or review type without a Sigla is tagged [TESTE] or [REVISÃO]', () => {
  const main = { number: 60754, title: 'Cadastro de descontos' };
  expect(
    followupTitle(
      { name: 'Testar funcionalidade - médio', shortName: null, workKind: 'test' },
      main,
    ),
  ).toBe('[TESTE] 60754 - Cadastro de descontos');
  expect(
    followupTitle({ name: 'Revisar o código', shortName: null, workKind: 'review' }, main),
  ).toBe('[REVISÃO] 60754 - Cadastro de descontos');
});

test('a Sigla still wins over the kind of work, and other types use their name', () => {
  const main = { number: 60754, title: 'Cadastro de descontos' };
  expect(
    followupTitle({ name: 'Testar funcionalidade', shortName: 'qa', workKind: 'test' }, main),
  ).toBe('[QA] 60754 - Cadastro de descontos');
  expect(
    followupTitle({ name: 'Documentar', shortName: null, workKind: 'implementation' }, main),
  ).toBe('[DOCUMENTAR] 60754 - Cadastro de descontos');
  expect(followupTitle({ name: 'Documentar', shortName: null, workKind: null }, main)).toBe(
    '[DOCUMENTAR] 60754 - Cadastro de descontos',
  );
});
