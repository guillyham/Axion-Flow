// A team's people, opened under its row in Configurações › Equipes: a dual list (user request
// 2026-11-29) with the company's active people outside the team on the left and the team's
// people on the right (its managers marked "Gestor"). → adds the chosen people and ← takes them
// off (that is Remover). Each person moved is its own request and its own event on the server. In
// one of the reader's own teams, when their permissions reach only their team, nobody can be added
// (the server says so, `addingPeopleWidensOwnReach`): a sentence takes the left list's place.
import type { TeamResponse, UserResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { DualList, type DualListItem } from '../components/DualList.js';
import { keys } from '../queries.js';
import { saveErrorText } from './useListSave.js';

const byName = (a: UserResponse, b: UserResponse) => a.name.localeCompare(b.name, 'pt-BR');

/** Active people not in the team yet, by name: the ones that can be added. */
function peopleOutside(team: TeamResponse, users: readonly UserResponse[]): UserResponse[] {
  const memberIds = new Set(team.members.map((member) => member.userId));
  return users.filter((user) => user.isActive && !memberIds.has(user.id)).sort(byName);
}

type Move = { direction: 'in' | 'out'; userIds: string[] };

export function TeamMembers({
  team,
  users,
}: {
  team: TeamResponse;
  users: readonly UserResponse[];
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const usersById = new Map(users.map((user) => [user.id, user]));

  // One request per person, one after the other, so each writes its own event in order.
  const move = useMutation({
    mutationFn: async ({ direction, userIds }: Move) => {
      for (const userId of userIds) {
        if (direction === 'in') await api.addTeamMember(team.id, userId);
        else await api.removeTeamMember(team.id, userId);
      }
    },
    // Also after a failure part-way: the people moved before it did move.
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.teams }),
  });

  const outside: DualListItem[] = peopleOutside(team, users).map((person) => ({
    id: person.id,
    label: person.name,
  }));
  const inside: DualListItem[] = team.members
    .map((member) => {
      const person = usersById.get(member.userId);
      return {
        id: member.userId,
        label: person?.name ?? t('settings.teams.unknownPerson'),
        detail: memberDetail(t, member.isManager, person?.isActive ?? true),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));

  return (
    <div className="team-members">
      <p className="team-members__hint">{t('settings.teams.dualListHint')}</p>
      <DualList
        outsideLabel={t('settings.teams.outside')}
        insideLabel={t('settings.teams.inside')}
        outside={outside}
        inside={inside}
        moveInLabel={t('settings.teams.moveIn', { team: team.name })}
        moveInBlocked={
          team.addingPeopleWidensOwnReach
            ? t('settings.users.errors.team_widens_own_reach')
            : undefined
        }
        moveOutLabel={t('settings.teams.moveOut', { team: team.name })}
        isBusy={move.isPending}
        onMoveIn={(userIds) => move.mutate({ direction: 'in', userIds })}
        onMoveOut={(userIds) => move.mutate({ direction: 'out', userIds })}
      />
      {move.isError && (
        <p className="error-text settings-form__error" role="alert">
          {saveErrorText(t, move.error)}
        </p>
      )}
    </div>
  );
}

/** "Gestor" for a manager, "inativo" for a deactivated person still on the team. */
function memberDetail(t: TFunction, isManager: boolean, isActive: boolean): string | undefined {
  const words: string[] = [];
  if (isManager) words.push(t('settings.teams.manager'));
  if (!isActive) words.push(t('settings.teams.inactive'));
  return words.length > 0 ? words.join(' · ') : undefined;
}
