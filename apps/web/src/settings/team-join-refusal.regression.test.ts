// Regression: when the server refuses to put somebody in a team, Configurações › Equipes and
// Usuários say why in pt-BR, in a sentence of its own, not as a generic failure: only an
// Administrador adds themself to a team (`cannot_add_self_to_team`), and adding anybody needs
// administering every board and project the team opens (`team_opens_unadministered_work`), and
// nobody whose permissions reach their team adds people to it (`team_widens_own_reach`), nor lets
// somebody else's reach people they do not reach themself (`team_widens_others_reach`).
import { describe, expect, it } from 'vitest';
import i18n from '../i18n/index.js';
import { ApiError } from '../api.js';
import { saveErrorText } from './useListSave.js';

describe('a refused team join', () => {
  it('says only an Administrador adds themself to a team', () => {
    const refusal = new ApiError(403, 'cannot_add_self_to_team', 'recusado');

    const text = saveErrorText(i18n.t, refusal);

    expect(text).toBe('Só um Administrador pode colocar a si mesmo em uma equipe.');
  });

  it('says an Administrador adds people to the team one’s own permissions reach', () => {
    const refusal = new ApiError(403, 'team_widens_own_reach', 'recusado');

    expect(saveErrorText(i18n.t, refusal)).toBe(
      'Você faz parte desta equipe, e o seu perfil tem permissões que valem só para a sua equipe. Por isso, só um Administrador pode colocar pessoas nela.',
    );
  });

  it('says an Administrador adds whom somebody in the team would reach and one does not', () => {
    const refusal = new ApiError(403, 'team_widens_others_reach', 'recusado');

    expect(saveErrorText(i18n.t, refusal)).toBe(
      'Alguém desta equipe, ou a própria pessoa, tem uma permissão que vale para toda a equipe e passaria a alcançar gente que você não alcança. Por isso, só um Administrador pode colocar esta pessoa nela.',
    );
  });

  it('says adding people needs administering what the team opens', () => {
    const refusal = new ApiError(403, 'team_opens_unadministered_work', 'recusado');

    const text = saveErrorText(i18n.t, refusal);

    expect(text).toBe(
      'Para colocar pessoas nesta equipe, é preciso ser administrador de todos os quadros dela e poder gerenciar projetos, ou ser Administrador.',
    );
  });
});
