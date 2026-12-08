// Configurações › Usuários (user request 2026-11-29; owner choices L1 and U3, 2026-12-03): the
// company's people as a table, Pessoa, Perfil, Equipes and Jornada, one row each (PersonRow.tsx),
// with a team filter beside the search. A click on a person opens them in place of the list
// (PersonEditor.tsx: details, teams, profile, Jornada and Férias e folgas), with "← Usuários" to
// come back; not as a modal over the panel (owner, 2026-12-03). "Adicionar usuário"
// (`people.invite`) opens the same form empty (NewPersonEditor.tsx). Desativar and Reativar, in the
// person editor, need `people.deactivate`. People are never deleted, since tasks and history point at
// them: a deactivated person cannot log in and leaves the pickers. The one exception is install.sh's
// `admin` setup account, which Excluir deletes for good (owner, 2026-12-07), also from itself. The
// server checks every change; this only hides what it would refuse.
import type { TeamResponse, UserResponse } from '@rr/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import { useCan } from '../permissions/can.js';
import { meQuery, permissionProfilesQuery, teamsQuery, usersQuery } from '../queries.js';
import { PlusSmall } from '../components/icons.js';
import { NewPersonEditor } from './NewPersonEditor.js';
import { peopleInTeamFilter, type TeamFilter } from './people.js';
import { PersonEditor } from './PersonEditor.js';
import { PERSON_COLUMNS, PersonRow } from './PersonRow.js';
import { SettingsList } from './SettingsList.js';
import { TabState } from './TabState.js';

/** What the tab shows: the list, one person, or a new person's empty form. */
type UsersView = { kind: 'list' } | { kind: 'person'; personId: string } | { kind: 'new' };

const byName = (a: UserResponse, b: UserResponse) => a.name.localeCompare(b.name, 'pt-BR');

export function UsersTab() {
  const { t } = useTranslation();
  const users = useQuery(usersQuery);
  const teams = useQuery(teamsQuery);
  const me = useQuery(meQuery);
  // Only for those who manage or bind profiles (404 for everybody else): then no profile names.
  const profiles = useQuery(permissionProfilesQuery).data ?? [];
  const mayInvite = useCan('people.invite');
  const mayEdit = useCan('people.edit');
  const mayBind = useCan('people.bind_profiles');
  const mayDeactivate = useCan('people.deactivate');
  const [teamFilter, setTeamFilter] = useState<TeamFilter>('all');
  const [view, setView] = useState<UsersView>({ kind: 'list' });
  const queryClient = useQueryClient();
  if (!users.data || !teams.data) return <TabState error={users.error ?? teams.error} />;

  const people = peopleInTeamFilter([...users.data].sort(byName), teams.data, teamFilter);
  const openPerson =
    view.kind === 'person' ? users.data.find((person) => person.id === view.personId) : undefined;
  const backToList = () => setView({ kind: 'list' });

  return (
    <>
      {/* Hidden, not gone, while a person is open: the search, the filters and the button that
          opened the person are as they were when "← Usuários" comes back. */}
      <div hidden={view.kind !== 'list'}>
        <SettingsList
          title={t('settings.tabs.users')}
          hint={t('settings.users.hint')}
          archiveHint={t('settings.users.deactivateHint')}
          showArchivedLabel={(count) => t('settings.users.showInactive', { count })}
          addForm={
            mayInvite && (
              <button
                type="button"
                className="button settings-add__open"
                onClick={() => setView({ kind: 'new' })}
              >
                <PlusSmall />
                {t('settings.users.add')}
              </button>
            )
          }
          items={people}
          isArchived={(person) => !person.isActive}
          searchText={(person) => [person.name, person.username, person.email]}
          emptyText={t('settings.users.empty')}
          columns={PERSON_COLUMNS.map((column) => ({ ...column, label: t(column.label) }))}
          filters={
            <TeamFilterSelect teams={teams.data} value={teamFilter} onChange={setTeamFilter} />
          }
          renderRow={(person) => (
            <PersonRow
              key={person.id}
              person={person}
              isMe={person.id === me.data?.id}
              teams={teams.data}
              profiles={profiles}
              mayOpen={mayEdit || mayBind || mayDeactivate}
              onOpen={() => setView({ kind: 'person', personId: person.id })}
            />
          )}
        />
      </div>
      {openPerson && (
        <PersonEditor
          key={openPerson.id}
          person={openPerson}
          teams={teams.data}
          profiles={profiles}
          mayEdit={mayEdit}
          mayBind={mayBind}
          mayToggleActive={mayDeactivate && openPerson.id !== me.data?.id}
          mayDelete={mayDeactivate && openPerson.isSetupAccount}
          onDeleted={
            openPerson.id === me.data?.id
              ? () => {
                  // Its sessions went with it: back to the login, nothing kept.
                  queryClient.clear();
                  window.location.assign('/login');
                }
              : backToList
          }
          mayManageAccess={
            me.data?.profile.isAdministrator === true && openPerson.id !== me.data.id
          }
          onBack={backToList}
        />
      )}
      {view.kind === 'new' && (
        <NewPersonEditor
          teams={teams.data}
          profiles={mayBind ? profiles : []}
          mayEdit={mayEdit}
          onBack={backToList}
        />
      )}
    </>
  );
}

/**
 * Todas as equipes, Sem equipe, or one team; only when the company has teams. A searchable select
 * (SelectField.tsx) in a box that keeps it beside the search instead of growing.
 */
function TeamFilterSelect({
  teams,
  value,
  onChange,
}: {
  teams: readonly TeamResponse[];
  value: TeamFilter;
  onChange: (filter: TeamFilter) => void;
}) {
  const { t } = useTranslation();
  if (teams.length === 0) return null;
  const byTeamName = [...teams].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const choices: SelectChoice[] = [
    { value: 'all', label: t('settings.users.allTeams') },
    { value: 'none', label: t('settings.users.withoutTeam') },
    ...byTeamName.map((team) => ({ value: team.id, label: team.name })),
  ];
  return (
    <div className="settings-list__filter">
      <SelectField
        label={t('settings.users.teamFilter')}
        value={value}
        choices={choices}
        onChange={onChange}
      />
    </div>
  );
}
