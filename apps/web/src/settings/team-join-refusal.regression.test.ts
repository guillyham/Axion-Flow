// Regression: when the server refuses to put somebody in a team because the team opens boards or
// projects the person saving does not see (`team_opens_hidden_work`), Configurações › Equipes and
// Usuários say so in pt-BR, in a sentence of its own, not as a generic failure.
import { describe, expect, it } from 'vitest';
import i18n from '../i18n/index.js';
import { ApiError } from '../api.js';
import { saveErrorText } from './useListSave.js';

describe('a refused team join', () => {
  it('tells the person why, in pt-BR', () => {
    const refusal = new ApiError(403, 'team_opens_hidden_work', 'recusado');

    const text = saveErrorText(i18n.t, refusal);

    expect(text).toBe(
      'Esta equipe dá acesso a quadros ou projetos que você não vê: só um Administrador pode colocar pessoas nela.',
    );
  });
});
