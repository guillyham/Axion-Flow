// A person, edited in Configurações › Usuários (owner choices U3 and L1, 2026-12-03): a click on
// their row opens this in place of the list, with "← Usuários" to go back (not a modal over the
// panel, owner 2026-12-03). One page: name, username, email, profile and time zone side by side,
// the teams as chips, Jornada as one line (WorkWeekField.tsx), then Férias e folgas and the
// personal holidays, which save one by one as before. "Adicionar usuário" opens the same form
// empty (NewPersonEditor.tsx).
//
// Name, username, email, teams and the time zone need `people.edit` reaching the person; Jornada,
// the time off and the holidays that or `lists.schedules_and_calendar`; the profile needs
// `people.bind_profiles` (settings/permissions.ts `rightsOnPerson`), and those beyond one's own show
// disabled (perfis/bindCeiling.ts). One Salvar saves them all;
// Cancelar, "← Usuários" or Esc go back to the list without saving. Under the form, administrators
// get Acesso (PersonAccessSection.tsx): Redefinir senha and Encerrar sessões, which act at once. A
// cell of the Usuários table opens it at its part (`openAt`, owner 2026-12-09): Perfil, Jornada or
// Férias e folgas.
import type { PermissionProfileResponse, TeamResponse, UserResponse } from '@rr/shared';
import { useQuery, type QueryFilters } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { SelectField } from '../components/SelectField.js';
import { bindLimitOf, profileChoice, type ProfileBinder } from '../perfis/bindCeiling.js';
import { ProfileFields } from '../profile/ProfileFields.js';
import { profileFieldChanges, profileFieldsDraftOf } from '../profile/profileForm.js';
import { keys, myProfileQuery } from '../queries.js';
import { HolidaysSection } from './HolidaysSection.js';
import { PersonAccessSection } from './PersonAccessSection.js';
import { PersonCalendarCard } from './PersonCalendar.js';
import { personChanges, teamIdsOf, type PersonDraft } from './people.js';
import { PersonEditorFrame } from './PersonEditorFrame.js';
import { Field, PersonCard, PersonTeams } from './PersonFields.js';
import { TimeOffSection } from './TimeOffSection.js';
import { useListSave } from './useListSave.js';
import { useWeekDraft } from './useWeekDraft.js';
import { WorkWeekField } from './WorkWeekField.js';
import type { PersonColumnKey } from './peopleTable.js';

/** A person's profile and teams show in Perfis and Equipes too; their week in Usuários. */
export const PEOPLE_REFRESH: readonly QueryFilters[] = [
  { queryKey: keys.users },
  { queryKey: keys.teams },
  { queryKey: keys.permissionProfiles },
  { queryKey: keys.workSchedules },
];

export function PersonEditor({
  person,
  teams,
  profiles,
  binder,
  mayEdit,
  mayEditCalendar,
  mayBind,
  mayToggleActive,
  mayDelete = false,
  onDeleted,
  mayManageAccess,
  onBack,
  openAt,
}: {
  person: UserResponse;
  teams: readonly TeamResponse[];
  profiles: readonly PermissionProfileResponse[];
  /** The person editing: the profiles they may give are those within their own. */
  binder: ProfileBinder;
  mayEdit: boolean;
  /** Jornada, Férias e folgas and personal holidays. */
  mayEditCalendar: boolean;
  mayBind: boolean;
  /** Desativar or Reativar: `people.deactivate`, and never on oneself. */
  mayToggleActive: boolean;
  /**
   * Excluir: only install.sh's `admin` setup account (`person.isSetupAccount`), for whoever has
   * `people.deactivate`, itself included (owner, 2026-12-07).
   */
  mayDelete?: boolean;
  /** After Excluir: back to the list, or to the login when one deleted oneself. */
  onDeleted?: () => void;
  /** Acesso (Redefinir senha, Encerrar sessões): administrators, and never on oneself. */
  mayManageAccess: boolean;
  /** Back to the list. */
  onBack: () => void;
  /** The part of the Usuários table's column that was clicked; the top when none. */
  openAt?: PersonColumnKey;
}) {
  const { t } = useTranslation();
  const currentTeamIds = teamIdsOf(teams, person.id);
  const [draft, setDraft] = useState<PersonDraft>({
    name: person.name,
    username: person.username,
    email: person.email ?? '',
    profileId: person.profileId,
    teamIds: currentTeamIds,
  });
  const [profileDraft, setProfileDraft] = useState(() => profileFieldsDraftOf(person));
  // Only for the Fuso field's "the company's" choice, which names the company's zone.
  const companyTimeZone = useQuery(myProfileQuery).data?.companyTimeZone ?? '';
  const week = useWeekDraft(person.id);
  const changes = {
    ...personChanges(person, currentTeamIds, draft),
    ...profileFieldChanges(person, profileDraft),
  };
  const hasPersonChanges = Object.keys(changes).length > 0;

  const save = useListSave(async () => {
    if (hasPersonChanges) await api.updateUser(person.id, changes);
    if (week.changedDays) await api.setWorkSchedule(person.id, { days: week.changedDays });
  }, PEOPLE_REFRESH);
  // Saves on its own, at once, and goes back to the list, where the person moves in or out of
  // the inactive ones.
  const activate = useListSave(
    () => api.updateUser(person.id, { isActive: !person.isActive }),
    PEOPLE_REFRESH,
  );
  // Excluir asks once more in place (Confirmar exclusão), then deletes for good.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const remove = useListSave(() => api.deleteSetupAccount(person.id), PEOPLE_REFRESH);
  const set = (fields: Partial<PersonDraft>) => setDraft({ ...draft, ...fields });
  // The profile the person has now can always be chosen back: it changes nothing.
  const profileChoices = profiles.map((profile) =>
    profileChoice(
      t,
      profile,
      profile.id === person.profileId ? null : bindLimitOf(binder, profile),
    ),
  );
  const canSave =
    (hasPersonChanges || week.changedDays !== null) &&
    !week.hasProblems &&
    draft.name.trim() !== '' &&
    draft.username.trim() !== '' &&
    !save.isPending;

  return (
    <PersonEditorFrame
      title={t('settings.users.editTitle', { name: person.name })}
      subtitle={[person.username, person.email].filter(Boolean).join(' · ')}
      avatarName={person.name}
      photoUrl={person.photoUrl}
      canSave={canSave}
      error={save.error ?? activate.error ?? remove.error}
      onSubmit={() => save.mutate(undefined, { onSuccess: onBack })}
      openAt={openAt}
      extraAction={
        <>
          {mayDelete && (
            <button
              type="button"
              className="button button--outline person-editor__deactivate"
              aria-label={
                confirmingDelete
                  ? undefined
                  : t('settings.users.deleteSetupAccountOf', { name: person.name })
              }
              title={t('settings.users.deleteSetupAccountHint')}
              disabled={remove.isPending}
              onClick={() => {
                if (!confirmingDelete) return setConfirmingDelete(true);
                remove.mutate(undefined, { onSuccess: onDeleted ?? onBack });
              }}
            >
              {confirmingDelete
                ? t('settings.users.confirmDeleteSetupAccount')
                : t('settings.users.deleteSetupAccount')}
            </button>
          )}
          {mayToggleActive && (
            <button
              type="button"
              className={
                person.isActive
                  ? 'button button--outline person-editor__deactivate'
                  : 'button button--outline'
              }
              disabled={activate.isPending}
              onClick={() => activate.mutate(undefined, { onSuccess: onBack })}
            >
              {person.isActive ? t('settings.users.deactivate') : t('settings.users.reactivate')}
            </button>
          )}
        </>
      }
      onBack={onBack}
      afterForm={
        <>
          {mayManageAccess && <PersonAccessSection person={person} />}
          <HolidaysSection userId={person.id} mayEdit={mayEditCalendar} />
        </>
      }
      side={
        <>
          <PersonCalendarCard person={person} />
          <div data-person-section="timeOff">
            <TimeOffSection person={person} mayEdit={mayEditCalendar} />
          </div>
        </>
      }
    >
      <PersonCard title={t('settings.users.details')}>
        <div className="person-editor__grid">
          <Field label={t('settings.users.name')}>
            <input
              className="input"
              aria-label={t('settings.nameOf', { name: person.name })}
              value={draft.name}
              disabled={!mayEdit}
              onChange={(event) => set({ name: event.target.value })}
            />
          </Field>
          <Field label={t('settings.users.username')}>
            <input
              className="input"
              aria-label={t('settings.users.usernameOf', { name: person.name })}
              value={draft.username}
              disabled={!mayEdit}
              onChange={(event) => set({ username: event.target.value })}
            />
          </Field>
          <Field label={t('settings.users.email')}>
            <input
              className="input"
              type="email"
              aria-label={t('settings.users.emailOf', { name: person.name })}
              value={draft.email}
              disabled={!mayEdit}
              onChange={(event) => set({ email: event.target.value })}
            />
          </Field>
          {profiles.length > 0 && (
            // A div, not Field's <label> around the field: that label would click the field
            // again when an option of its list is clicked, opening the list once more.
            <div className="form-field" data-person-section="profile">
              {t('settings.users.profile')}
              <SelectField
                label={t('settings.users.profileOf', { name: person.name })}
                value={draft.profileId}
                choices={profileChoices}
                disabled={!mayBind}
                onChange={(profileId) => set({ profileId })}
              />
            </div>
          )}
          <div className="person-editor__time-zone">
            <ProfileFields
              draft={profileDraft}
              companyTimeZone={companyTimeZone}
              disabled={!mayEdit}
              onChange={(fields) => setProfileDraft({ ...profileDraft, ...fields })}
            />
          </div>
        </div>
        <PersonTeams
          teams={teams}
          currentTeamIds={currentTeamIds}
          chosenIds={draft.teamIds}
          disabled={!mayEdit}
          onChange={(teamIds) => set({ teamIds })}
        />
      </PersonCard>
      <PersonCard section="schedule">
        <WorkWeekField personName={person.name} week={week} disabled={!mayEditCalendar} />
      </PersonCard>
    </PersonEditorFrame>
  );
}
