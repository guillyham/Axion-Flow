// Configurações › Equipes: the company's teams and their people, where teams are created, renamed,
// archived, locked and deleted. An archived team keeps its people and its boards, which still give
// access as before (spec §24); a locked one keeps them too, but its boards take nothing new. Only
// a team with no task on its boards can be deleted (TeamActions.tsx). Each row opens its people
// (TeamMembers.tsx). The top bar's Equipes is the read-only overview (routes/teams.tsx).
import type { TeamResponse, UserResponse } from '@rr/shared';
import { useQuery, type QueryFilters } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { keys, teamsQuery, usersQuery } from '../queries.js';
import { changesFrom, hasChanges } from './changes.js';
import { AddForm, RowEditor } from './SettingsForms.js';
import { SettingsList } from './SettingsList.js';
import { SettingsRow } from './SettingsRow.js';
import { TeamDeleteButton, TeamLockButton, TeamLockedChip } from './TeamActions.js';
import { TeamMembers } from './TeamMembers.js';
import { TeamTaskTypes } from './TeamTaskTypes.js';
import { useListSave } from './useListSave.js';

const TEAMS_REFRESH: readonly QueryFilters[] = [{ queryKey: keys.teams }];

/** The names of a team's people, so the search finds a team by who is in it. */
function memberNames(team: TeamResponse, usersById: Map<string, UserResponse>): string[] {
  return team.members.map((member) => usersById.get(member.userId)?.name ?? '');
}

export function TeamsTab() {
  const { t } = useTranslation();
  const teams = useQuery(teamsQuery);
  const users = useQuery(usersQuery);
  // The rows search and list the members by name, so they wait for both lists.
  const allUsers = users.data;
  const usersById = new Map((allUsers ?? []).map((user) => [user.id, user]));

  return (
    <SettingsList
      title={t('settings.tabs.teams')}
      hint={t('settings.teams.hint')}
      addForm={<NewTeamForm />}
      items={allUsers ? teams.data : undefined}
      loadError={teams.error ?? users.error}
      isArchived={(team) => team.isArchived}
      searchText={(team) => [team.name, ...memberNames(team, usersById)]}
      emptyText={t('settings.teams.empty')}
      renderRow={(team) => (
        <SettingsRow
          key={team.id}
          name={team.name}
          isArchived={team.isArchived}
          setArchived={(isArchived) => api.updateTeam(team.id, { isArchived })}
          refresh={TEAMS_REFRESH}
          renderEditor={(close) => <TeamEditor team={team} onDone={close} />}
          chips={team.isLocked && <TeamLockedChip />}
          actions={
            <>
              <TeamLockButton team={team} refresh={TEAMS_REFRESH} />
              <TeamTaskTypes team={team} />
              <TeamDeleteButton team={team} refresh={TEAMS_REFRESH} />
            </>
          }
          panel={{
            buttonText: t('settings.teams.people', { count: team.members.length }),
            buttonLabel: t('settings.teams.peopleOf', { name: team.name }),
            render: () => <TeamMembers team={team} users={allUsers ?? []} />,
          }}
        />
      )}
    />
  );
}

function NewTeamForm() {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const create = useListSave(api.createTeam, TEAMS_REFRESH);

  return (
    <AddForm
      title={t('settings.teams.new')}
      openLabel={t('settings.teams.add')}
      canSave={name.trim() !== ''}
      isSaving={create.isPending}
      error={create.error}
      onSubmit={(close) => create.mutate({ name: name.trim() }, { onSuccess: close })}
      onClose={() => {
        setName('');
        create.reset();
      }}
    >
      <label className="stacked-field settings-add__name">
        <span className="stacked-field__label">{t('settings.teams.new')}</span>
        <input
          className="input"
          aria-label={t('settings.teams.newName')}
          placeholder={t('settings.name')}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
    </AddForm>
  );
}

function TeamEditor({ team, onDone }: { team: TeamResponse; onDone: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(team.name);
  const changes = changesFrom(team, { name: name.trim() });
  const save = useListSave(() => api.updateTeam(team.id, changes), TEAMS_REFRESH);

  return (
    <RowEditor
      name={team.name}
      canSave={hasChanges(changes) && name.trim() !== ''}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate(undefined, { onSuccess: onDone })}
      onCancel={onDone}
    >
      <input
        className="input settings-row__name-input"
        aria-label={t('settings.nameOf', { name: team.name })}
        value={name}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />
    </RowEditor>
  );
}
