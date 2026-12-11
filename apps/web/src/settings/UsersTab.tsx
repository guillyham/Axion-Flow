// Configurações › Usuários (user request 2026-11-29; owner choices L1 and U3, 2026-12-03): the
// company's people as a table, one row each (PersonRow.tsx), with a team filter beside the search.
// Its columns, Pessoa, Perfil, Jornada and Férias, each sort it (owner, 2026-12-09, after
// Runrun.it's users list; peopleTable.ts). A click on a person opens them in place of the list
// (PersonEditor.tsx: details, teams, profile, Jornada and Férias e folgas), at the part of the
// clicked cell, with "← Usuários" to come back; not as a modal over the panel (owner,
// 2026-12-03). "Adicionar usuário" (`people.invite`) opens the same form empty
// (NewPersonEditor.tsx). Desativar and Reativar, in the person editor, need `people.deactivate`.
// People are never deleted, since tasks and history point at them: a deactivated person cannot
// log in and leaves the pickers. The one exception is install.sh's `admin` setup account, which
// Excluir deletes for good (owner, 2026-12-07), also from itself. The server checks every change;
// this only hides what it would refuse. While the people come, the title, search and headings show
// at once over placeholder rows (owner, 2026-12-10; SettingsList.tsx).
import type { PermissionProfileResponse, TeamResponse, UserResponse } from '@rr/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import { useProfileBinder } from '../perfis/bindCeiling.js';
import { useCan } from '../permissions/can.js';
import { meQuery, permissionProfilesQuery, teamsQuery, usersQuery } from '../queries.js';
import { PlusSmall } from '../components/icons.js';
import { NewPersonEditor } from './NewPersonEditor.js';
import { peopleInTeamFilter, type TeamFilter } from './people.js';
import { rightsOnNewPerson, rightsOnPerson, type PersonRights } from './permissions.js';
import {
  DEFAULT_PERSON_SORT,
  PERSON_COLUMNS,
  sortPeople,
  type PersonColumnKey,
} from './peopleTable.js';
import { PersonEditor } from './PersonEditor.js';
import { PersonRow } from './PersonRow.js';
import { SettingsList } from './SettingsList.js';
import { usePeopleFacts } from './usePeopleFacts.js';

/**
 * What the tab shows: the list, one person (opened at the part of the clicked column, if any), or
 * a new person's empty form.
 */
type UsersView =
  | { kind: 'list' }
  | { kind: 'person'; personId: string; openAt?: PersonColumnKey }
  | { kind: 'new' };

const NO_PEOPLE: readonly UserResponse[] = [];
const NO_TEAMS: readonly TeamResponse[] = [];
const NO_PROFILES: readonly PermissionProfileResponse[] = [];
const NO_RIGHTS: PersonRights = {
  mayEdit: false,
  mayEditCalendar: false,
  mayBind: false,
  mayDeactivate: false,
};

export function UsersTab() {
  const { t } = useTranslation();
  const users = useQuery(usersQuery);
  const teams = useQuery(teamsQuery);
  const me = useQuery(meQuery);
  // Only for those who manage or bind profiles (404 for everybody else): then no profile names.
  const profilesQuery = useQuery(permissionProfilesQuery);
  const profiles = profilesQuery.data ?? NO_PROFILES;
  const binder = useProfileBinder();
  const mayInvite = useCan('people.invite');
  const mayBind = useCan('people.bind_profiles');
  const maySeeProfiles = useCan('people.manage_profiles') || mayBind;
  const [teamFilter, setTeamFilter] = useState<TeamFilter>('all');
  const [showInactive, setShowInactive] = useState(false);
  const [sort, setSort] = useState(DEFAULT_PERSON_SORT);
  const [view, setView] = useState<UsersView>({ kind: 'list' });
  const queryClient = useQueryClient();
  const inTeam = peopleInTeamFilter(users.data ?? NO_PEOPLE, teams.data ?? [], teamFilter);
  // Each person's week and time off load one by one: only for the people the list can show.
  const factsOf = usePeopleFacts(
    inTeam.filter((person) => person.isActive || showInactive),
    profiles,
  );
  const isLoaded = users.data !== undefined && teams.data !== undefined;
  const people = isLoaded ? sortPeople(inTeam, sort, factsOf) : undefined;
  // Without the profiles' names (404 for whoever neither manages nor binds them), no Perfil; while
  // they come, its heading shows for whoever will get them.
  const showProfile = profiles.length > 0 || (profilesQuery.isPending && maySeeProfiles);
  const columns = PERSON_COLUMNS.filter((column) => showProfile || column.key !== 'profile');
  const openPerson =
    view.kind === 'person' ? users.data?.find((person) => person.id === view.personId) : undefined;
  // Each person apart: Editar and Desativar pessoas may reach only the team's.
  const rightsOn = (personId: string): PersonRights =>
    me.data ? rightsOnPerson(me.data, personId, teams.data ?? NO_TEAMS) : NO_RIGHTS;
  const openRights = openPerson ? rightsOn(openPerson.id) : NO_RIGHTS;
  const newRights = me.data ? rightsOnNewPerson(me.data) : NO_RIGHTS;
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
            mayInvite &&
            isLoaded && (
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
          loadError={users.error ?? teams.error}
          isArchived={(person) => !person.isActive}
          showArchived={showInactive}
          onShowArchivedChange={setShowInactive}
          searchText={(person) => [person.name, person.username, person.email]}
          emptyText={t('settings.users.empty')}
          columns={columns.map((column) => ({ ...column, label: t(column.label) }))}
          sort={{ current: sort, onSort: setSort }}
          filters={
            <TeamFilterSelect
              teams={teams.data ?? NO_TEAMS}
              value={teamFilter}
              onChange={setTeamFilter}
            />
          }
          renderRow={(person) => (
            <PersonRow
              key={person.id}
              person={person}
              isMe={person.id === me.data?.id}
              facts={factsOf(person.id)}
              showProfile={showProfile}
              mayOpen={Object.values(rightsOn(person.id)).some(Boolean)}
              onOpen={(openAt) => setView({ kind: 'person', personId: person.id, openAt })}
            />
          )}
        />
      </div>
      {openPerson && teams.data && (
        <PersonEditor
          key={openPerson.id}
          person={openPerson}
          openAt={view.kind === 'person' ? view.openAt : undefined}
          teams={teams.data}
          profiles={profiles}
          binder={binder}
          mayEdit={openRights.mayEdit}
          mayEditCalendar={openRights.mayEditCalendar}
          mayBind={openRights.mayBind}
          mayToggleActive={openRights.mayDeactivate && openPerson.id !== me.data?.id}
          mayDelete={openRights.mayDeactivate && openPerson.isSetupAccount}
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
      {view.kind === 'new' && teams.data && (
        <NewPersonEditor
          teams={teams.data}
          profiles={mayBind ? profiles : []}
          binder={binder}
          mayEdit={newRights.mayEdit}
          mayEditCalendar={newRights.mayEditCalendar}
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
