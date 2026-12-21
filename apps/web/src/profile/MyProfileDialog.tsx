// Meu perfil (user request 2026-11-29): a modal from the account
// menu, never a route (settings open as modals). Since the owner's pick B (2026-12-03,
// docs/design/my-profile-redesign-mocks.html) its sections sit in a list on the left, like
// Configurações, and the chosen one beside it:
// - Perfil: the photo beside Nome, E-mail and Língua (IdentityFields.tsx);
// - Preferências: Fuso horário, "Ao abrir uma tarefa", "Botão do meio numa aba", "Fechar janelas
//   ao clicar fora", "Play em Por prioridade" and "Salvar descrição automaticamente", personal
//   preferences sent to `PATCH /me/preferences` with the rest;
// - Senha: Redefinir senha with its own button (PasswordSection.tsx);
// - API: the credentials, masked until asked for (ApiCredentialsSection.tsx).
// The modal keeps one size whichever section shows, so switching never resizes it; the header and
// Cancelar/Salvar stay put while a section scrolls. Salvar sends what changed in Perfil and
// Preferências (and the new photo) and closes; every avatar then shows the photo.
// Cargo, Na empresa desde, Telefone and Data de nascimento were taken out (2026-11-29: "all these
// are useless"); Google/Microsoft/Apple sign-in and WhatsApp stay off entirely (user decision
// 2026-11-29). Redefinir senha needs the current password; there is no "forgot password" here.
import type { MyProfileResponse, UserPreferences } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import { api, type Me } from '../api.js';
import { TabList } from '../components/TabList.js';
import { useModal } from '../components/useModal.js';
import { Close } from '../components/icons.js';
import { usePreferences } from '../preferences.js';
import { keys, myProfileQuery } from '../queries.js';
import { ApiCredentialsSection } from './ApiCredentialsSection.js';
import { DescriptionAutosaveField } from './DescriptionAutosaveField.js';
import { IdentityFields } from './IdentityFields.js';
import { PasswordSection } from './PasswordSection.js';
import type { PhotoChoice } from './PhotoField.js';
import { ProfileFields } from './ProfileFields.js';
import { TaskOpeningField } from './TaskOpeningField.js';
import { OutsideClickField } from './OutsideClickField.js';
import { PriorityOnPlayField } from './PriorityOnPlayField.js';
import { TabMiddleClickField } from './TabMiddleClickField.js';
import { ScreenTabsField } from './ScreenTabsField.js';
import { profileChanges, profileDraftOf, type ProfileDraft } from './profileForm.js';

const SECTIONS = ['profile', 'preferences', 'password', 'api'] as const;
type Section = (typeof SECTIONS)[number];

export function MyProfileDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  const profile = useQuery(myProfileQuery);

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--profile"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <div className="modal__header">
        <h2 className="modal__title" id={headingId}>
          {t('profile.title')}
        </h2>
        <button
          type="button"
          className="icon-button"
          aria-label={t('dialog.close')}
          title={t('dialog.close')}
          onClick={onClose}
        >
          <Close />
        </button>
      </div>
      {profile.data ? (
        <ProfileForm saved={profile.data} onDone={onClose} />
      ) : (
        <div className="modal__body">
          {profile.isError ? (
            <p className="error-text" role="alert">
              {profile.error.message}
            </p>
          ) : (
            <LoadingPlaceholder rows={5} />
          )}
        </div>
      )}
    </dialog>
  );
}

/** Saves the changed fields, then the photo; puts the result where the app shows it. */
function useSaveProfile(saved: MyProfileResponse) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ draft, photo }: { draft: ProfileDraft; photo: PhotoChoice }) => {
      const changes = profileChanges(saved, draft);
      let result = saved;
      if (Object.keys(changes).length > 0) result = await api.updateMyProfile(changes);
      if (photo.kind === 'new') result = await api.uploadMyPhoto(photo.file);
      if (photo.kind === 'remove') result = await api.removeMyPhoto();
      return result;
    },
    onSuccess: (result) => {
      queryClient.setQueryData(keys.myProfile, result);
      // The top bar reads `me`, which is never refetched on its own (queries.ts).
      queryClient.setQueryData<Me>(keys.me, (me) =>
        me ? { ...me, name: result.name, email: result.email, photoUrl: result.photoUrl } : me,
      );
      void queryClient.invalidateQueries({ queryKey: keys.users });
    },
  });
}

/** What saving "Abrir telas em abas" changes: turning it off also closes the screen tabs. */
function screenTabsChanges(
  isOn: boolean,
  wasOn: boolean,
): Partial<Pick<UserPreferences, 'openScreensInTabs' | 'screenTabs'>> {
  if (isOn === wasOn) return {};
  return isOn ? { openScreensInTabs: true } : { openScreensInTabs: false, screenTabs: [] };
}

function ProfileForm({ saved, onDone }: { saved: MyProfileResponse; onDone: () => void }) {
  const { t } = useTranslation();
  const [section, setSection] = useState<Section>('profile');
  const [draft, setDraft] = useState(() => profileDraftOf(saved));
  const [photo, setPhoto] = useState<PhotoChoice>({ kind: 'keep' });
  const preferences = usePreferences();
  const [openTasksIn, setOpenTasksIn] = useState(preferences.preferences.openTasksIn);
  const [priorityOnPlay, setPriorityOnPlay] = useState(preferences.preferences.priorityOnPlay);
  const [tabMiddleClick, setTabMiddleClick] = useState(preferences.preferences.tabMiddleClick);
  const [openScreensInTabs, setOpenScreensInTabs] = useState(
    preferences.preferences.openScreensInTabs,
  );
  const [closeModalsOnOutsideClick, setCloseModalsOnOutsideClick] = useState(
    preferences.preferences.closeModalsOnOutsideClick,
  );
  const [descriptionAutosaveMinutes, setDescriptionAutosaveMinutes] = useState(
    preferences.preferences.descriptionAutosaveMinutes,
  );
  const save = useSaveProfile(saved);
  const idPrefix = useId();
  const tabId = (tab: Section) => `${idPrefix}-tab-${tab}`;
  const panelId = (tab: Section) => `${idPrefix}-panel-${tab}`;
  const set = (fields: Partial<ProfileDraft>) => setDraft({ ...draft, ...fields });
  const hasProfileChanges =
    Object.keys(profileChanges(saved, draft)).length > 0 || photo.kind !== 'keep';
  const preferenceChanges = {
    ...(openTasksIn === preferences.preferences.openTasksIn ? {} : { openTasksIn }),
    ...(priorityOnPlay === preferences.preferences.priorityOnPlay ? {} : { priorityOnPlay }),
    ...(tabMiddleClick === preferences.preferences.tabMiddleClick ? {} : { tabMiddleClick }),
    ...screenTabsChanges(openScreensInTabs, preferences.preferences.openScreensInTabs),
    ...(closeModalsOnOutsideClick === preferences.preferences.closeModalsOnOutsideClick
      ? {}
      : { closeModalsOnOutsideClick }),
    ...(descriptionAutosaveMinutes === preferences.preferences.descriptionAutosaveMinutes
      ? {}
      : { descriptionAutosaveMinutes }),
  };
  const hasPreferenceChanges = Object.keys(preferenceChanges).length > 0;
  const canSave =
    (hasProfileChanges || hasPreferenceChanges) && draft.name.trim() !== '' && !save.isPending;

  // Every section stays mounted, only hidden, so what was typed in one survives a visit to another.
  const panel = (tab: Section, content: ReactNode) => (
    <div
      className="profile__panel"
      role="tabpanel"
      id={panelId(tab)}
      aria-labelledby={tabId(tab)}
      hidden={tab !== section}
    >
      {content}
    </div>
  );

  return (
    <form
      className="modal__form profile"
      // Only when true: the Senha section's boxes are told apart by what was typed in them.
      data-unsaved={hasProfileChanges || hasPreferenceChanges || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        if (hasPreferenceChanges) preferences.update(preferenceChanges, { immediate: true });
        save.mutate({ draft, photo }, { onSuccess: onDone });
      }}
    >
      <div className="profile__split">
        <TabList
          tabs={SECTIONS}
          current={section}
          onChange={setSection}
          label={t('profile.sections.label')}
          labelOf={(tab) => t(`profile.sections.${tab}`)}
          tabId={tabId}
          panelId={panelId}
          className="profile__sections"
          tabClassName="profile__section-tab"
          orientation="vertical"
        />
        <div className="profile__panels">
          {panel(
            'profile',
            <IdentityFields
              draft={draft}
              savedName={saved.name}
              savedPhotoUrl={saved.photoUrl}
              photo={photo}
              onChange={set}
              onChoosePhoto={setPhoto}
            />,
          )}
          {panel(
            'preferences',
            <>
              <ProfileFields draft={draft} companyTimeZone={saved.companyTimeZone} onChange={set} />
              <TaskOpeningField value={openTasksIn} onChange={setOpenTasksIn} />
              <TabMiddleClickField value={tabMiddleClick} onChange={setTabMiddleClick} />
              <ScreenTabsField value={openScreensInTabs} onChange={setOpenScreensInTabs} />
              <OutsideClickField
                value={closeModalsOnOutsideClick}
                onChange={setCloseModalsOnOutsideClick}
              />
              <PriorityOnPlayField value={priorityOnPlay} onChange={setPriorityOnPlay} />
              <DescriptionAutosaveField
                value={descriptionAutosaveMinutes}
                onChange={setDescriptionAutosaveMinutes}
              />
            </>,
          )}
          {panel('password', <PasswordSection />)}
          {panel('api', <ApiCredentialsSection userId={saved.id} />)}
        </div>
      </div>
      {save.isError && (
        <p className="modal__problem error-text" role="alert">
          {save.error.message}
        </p>
      )}
      <div className="modal__footer">
        <button type="button" className="button button--ghost" onClick={onDone}>
          {t('dialog.cancel')}
        </button>
        <button type="submit" className="button" disabled={!canSave}>
          {save.isPending ? t('profile.saving') : t('profile.save')}
        </button>
      </div>
    </form>
  );
}
