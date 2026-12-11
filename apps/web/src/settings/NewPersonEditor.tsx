// Nova pessoa: "Adicionar usuário" in Configurações › Usuários opens the person editor empty, in
// place of the list (owner choice U3, 2026-12-03), so adding someone looks like editing them: name,
// username (it follows the name until typed), email, initial password and profile, then the teams
// and Jornada. The initial password is required, with its minimum length written under it, and the
// person replaces it at their first login (owner decision 2026-12-07). Férias e folgas come once the person exists, when they are opened.
//
// Inviting needs `people.invite`; teams and Jornada need `people.edit` too, so they show only to
// those who may set them. The server takes a new person in one request and their teams and week in
// two more; if one of those fails, Salvar tries again without making the person twice.
import type { PermissionProfileResponse, TeamResponse, UserResponse } from '@rr/shared';
import { PASSWORD_MIN_LENGTH, usernamesFromName } from '@rr/shared';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import { newPersonBindLimitOf, profileChoice, type ProfileBinder } from '../perfis/bindCeiling.js';
import { newPersonBody, type NewPersonForm } from './people.js';
import { PEOPLE_REFRESH } from './PersonEditor.js';
import { PersonEditorFrame } from './PersonEditorFrame.js';
import { Field, PersonCard, PersonTeams } from './PersonFields.js';
import { useListSave } from './useListSave.js';
import { useWeekDraft } from './useWeekDraft.js';
import { WorkWeekField } from './WorkWeekField.js';

const EMPTY_FORM: NewPersonForm = {
  name: '',
  username: '',
  email: '',
  password: '',
  profileId: '',
};

export function NewPersonEditor({
  teams,
  profiles,
  binder,
  mayEdit,
  mayEditCalendar,
  onBack,
}: {
  teams: readonly TeamResponse[];
  /** The profiles one may choose from: none without `people.bind_profiles`. */
  profiles: readonly PermissionProfileResponse[];
  /** The person adding them: the profiles beyond their own show disabled. */
  binder: ProfileBinder;
  /** Whether the new person's teams may be chosen. */
  mayEdit: boolean;
  /** Whether their Jornada may be set. */
  mayEditCalendar: boolean;
  /** Back to the list. */
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const passwordRuleId = useId();
  const [form, setForm] = useState(EMPTY_FORM);
  // Until the username is typed, it follows the name ("Ana Souza" → "ana.souza").
  const [isUsernameTyped, setIsUsernameTyped] = useState(false);
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const week = useWeekDraft(null);
  const username = isUsernameTyped ? form.username : (usernamesFromName(form.name)[0] ?? '');
  const filled = { ...form, username };
  const set = (changes: Partial<NewPersonForm>) => setForm({ ...form, ...changes });
  // Membro (padrão) leaves the profile to the server's default.
  const profileChoices: SelectChoice[] = [
    { value: '', label: t('settings.users.defaultProfile') },
    ...profiles.map((profile) => profileChoice(t, profile, newPersonBindLimitOf(binder, profile))),
  ];

  // The person once made, so a retry after a failed team or week save does not make them again.
  const created = useRef<UserResponse | null>(null);
  const save = useListSave(async () => {
    created.current ??= await api.createUser(newPersonBody(filled, profiles));
    const personId = created.current.id;
    if (teamIds.length > 0) await api.updateUser(personId, { teamIds });
    if (week.changedDays) await api.setWorkSchedule(personId, { days: week.changedDays });
  }, PEOPLE_REFRESH);
  const canSave =
    filled.name.trim() !== '' &&
    filled.username.trim() !== '' &&
    form.password.length >= PASSWORD_MIN_LENGTH &&
    !week.hasProblems &&
    !save.isPending;

  return (
    <PersonEditorFrame
      title={t('settings.users.new')}
      avatarName={form.name}
      canSave={canSave}
      error={save.error}
      onSubmit={() => save.mutate(undefined, { onSuccess: onBack })}
      onBack={onBack}
    >
      <PersonCard title={t('settings.users.details')}>
        <div className="person-editor__grid">
          <Field label={t('settings.users.name')}>
            <input
              className="input"
              aria-label={t('settings.users.newName')}
              autoComplete="off"
              value={form.name}
              onChange={(event) => set({ name: event.target.value })}
            />
          </Field>
          <Field label={t('settings.users.username')}>
            <input
              className="input"
              aria-label={t('settings.users.newUsername')}
              autoComplete="off"
              value={username}
              onChange={(event) => {
                setIsUsernameTyped(true);
                set({ username: event.target.value });
              }}
            />
          </Field>
          <Field label={`${t('settings.users.email')} (${t('settings.users.optional')})`}>
            <input
              className="input"
              type="email"
              aria-label={t('settings.users.newEmail')}
              autoComplete="off"
              value={form.email}
              onChange={(event) => set({ email: event.target.value })}
            />
          </Field>
          <Field label={t('settings.users.password')}>
            <input
              className="input"
              type="password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              aria-label={t('settings.users.newPassword')}
              aria-describedby={passwordRuleId}
              autoComplete="new-password"
              value={form.password}
              onChange={(event) => set({ password: event.target.value })}
            />
            <span id={passwordRuleId} className="person-editor__hint">
              {t('settings.users.passwordRule', { count: PASSWORD_MIN_LENGTH })}
            </span>
          </Field>
          {profiles.length > 0 && (
            // A div, not Field's <label> around the field: that label would click the field
            // again when an option of its list is clicked, opening the list once more.
            <div className="form-field">
              {t('settings.users.profile')}
              <SelectField
                label={t('settings.users.newProfile')}
                value={form.profileId}
                choices={profileChoices}
                onChange={(profileId) => set({ profileId })}
              />
            </div>
          )}
        </div>
        {mayEdit && (
          <PersonTeams
            teams={teams}
            currentTeamIds={[]}
            chosenIds={teamIds}
            disabled={false}
            onChange={setTeamIds}
          />
        )}
      </PersonCard>
      {mayEditCalendar && (
        <PersonCard>
          <WorkWeekField
            personName={filled.name.trim() || t('settings.users.new')}
            week={week}
            disabled={false}
          />
        </PersonCard>
      )}
    </PersonEditorFrame>
  );
}
