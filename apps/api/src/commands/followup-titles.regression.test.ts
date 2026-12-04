// Follow-up titles must not accumulate the title prefixes of earlier tasks.
import { expect, test } from 'vitest';
import { followupTitle } from './chain.js';

test('a follow-up of a prefixed task has one prefix and one main-task reference', () => {
  expect(
    followupTitle(
      { name: 'Teste', shortName: 'TESTAR FUNCIONALIDADE - MÉDIO' },
      {
        number: 64186,
        title:
          '[TESTAR FUNCIONALIDADE - MÉDIO] 64186 - [TESTAR FUNCIONALIDADE - MÉDIO] 64186 - teste',
      },
    ),
  ).toBe('[TESTAR FUNCIONALIDADE - MÉDIO] 64186 - teste');
});
