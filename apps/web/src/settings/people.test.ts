// The rules behind Configurações › Usuários: a person's teams, the body of a new person and the
// changes an edit sends.
import type { PermissionProfileResponse, TeamResponse, UserResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  newPersonBody,
  peopleInTeamFilter,
  personChanges,
  splitTeamNames,
  teamIdsOf,
  teamsToOffer,
} from './people.js';

function team(id: string, memberIds: string[], isArchived = false): TeamResponse {
  return {
    id,
    name: id,
    isArchived,
    isLocked: false,
    members: memberIds.map((userId) => ({ userId, isManager: false })),
    createdAt: '',
    updatedAt: '',
  };
}

function profile(id: string, builtInRole: PermissionProfileResponse['builtInRole']) {
  return { id, builtInRole } as PermissionProfileResponse;
}

const ana = {
  id: 'ana',
  name: 'Ana',
  username: 'ana',
  email: 'ana@example.com',
  profileId: 'membro',
} as UserResponse;

describe('teamIdsOf', () => {
  it('lists the teams the person is in', () => {
    const teams = [team('produto', ['ana', 'bia']), team('suporte', ['bia'])];
    expect(teamIdsOf(teams, 'ana')).toEqual(['produto']);
  });
});

describe('teamsToOffer', () => {
  it('leaves archived teams out, unless the person is already in one', () => {
    const teams = [team('aberta', []), team('velha', [], true), team('dela', ['ana'], true)];
    expect(teamsToOffer(teams, ['dela']).map((offered) => offered.id)).toEqual(['aberta', 'dela']);
  });
});

describe('newPersonBody', () => {
  const profiles = [profile('gestor', 'manager'), profile('vendas', null)];

  it('a built-in profile gives its role and is not sent (it is the role’s default)', () => {
    const body = newPersonBody(
      { name: ' Bia ', username: 'bia', email: '', password: 'senha-inicial', profileId: 'gestor' },
      profiles,
    );
    expect(body).toEqual({
      name: 'Bia',
      username: 'bia',
      role: 'manager',
      password: 'senha-inicial',
    });
  });

  it('a profile of the company’s own is sent, with the Membro role', () => {
    const body = newPersonBody(
      {
        name: 'Caio',
        username: 'caio',
        email: 'caio@example.com',
        password: 'senha-inicial',
        profileId: 'vendas',
      },
      profiles,
    );
    expect(body).toEqual({
      name: 'Caio',
      username: 'caio',
      email: 'caio@example.com',
      password: 'senha-inicial',
      role: 'member',
      profileId: 'vendas',
    });
  });

  it('no profile chosen: a Membro', () => {
    const body = newPersonBody(
      { name: 'Davi', username: 'davi', email: '', password: 'senha-inicial', profileId: '' },
      profiles,
    );
    expect(body.role).toBe('member');
    expect(body).not.toHaveProperty('profileId');
  });
});

describe('personChanges', () => {
  it('sends only what differs; an emptied email is null', () => {
    const changes = personChanges(ana, ['produto'], {
      name: 'Ana',
      username: 'ana.s',
      email: '',
      profileId: 'membro',
      teamIds: ['produto'],
    });
    expect(changes).toEqual({ username: 'ana.s', email: null });
  });

  it('teams are sent whole when the set changed, in any order', () => {
    expect(personChanges(ana, ['a', 'b'], { ...sameAs(ana), teamIds: ['b', 'a'] })).toEqual({});
    expect(personChanges(ana, ['a'], { ...sameAs(ana), teamIds: ['a', 'b'] })).toEqual({
      teamIds: ['a', 'b'],
    });
  });

  it('a new profile is sent', () => {
    expect(personChanges(ana, [], { ...sameAs(ana), profileId: 'gestor' })).toEqual({
      profileId: 'gestor',
    });
  });
});

function sameAs(person: UserResponse) {
  return {
    name: person.name,
    username: person.username,
    email: person.email ?? '',
    profileId: person.profileId,
    teamIds: [] as string[],
  };
}

describe('splitTeamNames: the teams a Usuários row writes out, and the "+N" rest', () => {
  it('writes out up to two teams', () => {
    expect(splitTeamNames(['Produto', 'Qualidade'])).toEqual({
      shown: ['Produto', 'Qualidade'],
      hidden: [],
    });
  });

  it('keeps the rest for the "+N"', () => {
    expect(splitTeamNames(['Mobile', 'Web', 'Produto', 'Qualidade'])).toEqual({
      shown: ['Mobile', 'Web'],
      hidden: ['Produto', 'Qualidade'],
    });
  });

  it('has nothing for someone with no team', () => {
    expect(splitTeamNames([])).toEqual({ shown: [], hidden: [] });
  });
});

describe('peopleInTeamFilter: the team filter of Usuários', () => {
  const bia = { ...ana, id: 'bia', name: 'Bia' } as UserResponse;
  const caio = { ...ana, id: 'caio', name: 'Caio' } as UserResponse;
  const people = [ana, bia, caio];
  const teams = [team('produto', ['ana', 'bia']), team('suporte', ['bia'])];

  it('shows everybody under Todas as equipes', () => {
    expect(peopleInTeamFilter(people, teams, 'all')).toEqual(people);
  });

  it('shows the people of the team chosen', () => {
    expect(peopleInTeamFilter(people, teams, 'suporte')).toEqual([bia]);
  });

  it('shows the people in no team under Sem equipe', () => {
    expect(peopleInTeamFilter(people, teams, 'none')).toEqual([caio]);
  });
});
