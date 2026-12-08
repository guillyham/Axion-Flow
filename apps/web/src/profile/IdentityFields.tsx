// Meu perfil › Perfil: the photo in a column on the left, and beside it Nome, E-mail and Língua
// (owner pick B, 2026-12-03: the photo sits with the fields it belongs to, not apart above them).
// Língua is the app's searchable select (SelectField.tsx).
import { APP_LOCALES } from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { SelectField } from '../components/SelectField.js';
import { PhotoField, type PhotoChoice } from './PhotoField.js';
import type { ProfileDraft } from './profileForm.js';

export function IdentityFields({
  draft,
  savedName,
  savedPhotoUrl,
  photo,
  onChange,
  onChoosePhoto,
}: {
  draft: ProfileDraft;
  savedName: string;
  savedPhotoUrl: string | null;
  photo: PhotoChoice;
  onChange: (fields: Partial<ProfileDraft>) => void;
  onChoosePhoto: (photo: PhotoChoice) => void;
}) {
  const { t } = useTranslation();
  const ids = { name: useId(), email: useId(), language: useId() };
  const languageChoices = APP_LOCALES.map((locale) => ({
    value: locale,
    label: t(`profile.languages.${locale}`),
  }));
  return (
    <div className="profile-identity">
      <PhotoField
        name={draft.name || savedName}
        savedUrl={savedPhotoUrl}
        choice={photo}
        onChoose={onChoosePhoto}
      />
      <div className="profile-identity__fields">
        <div className="profile-field">
          <label className="profile-field__label" htmlFor={ids.name}>
            {t('profile.name')}
            <span className="profile-field__required"> ({t('profile.required')})</span>
          </label>
          <input
            id={ids.name}
            className="input"
            required
            autoComplete="name"
            value={draft.name}
            onChange={(event) => onChange({ name: event.target.value })}
          />
        </div>
        <div className="profile-field">
          <label className="profile-field__label" htmlFor={ids.email}>
            {t('profile.email')}
          </label>
          <input
            id={ids.email}
            className="input"
            type="email"
            autoComplete="email"
            value={draft.email}
            onChange={(event) => onChange({ email: event.target.value })}
          />
        </div>
        <div className="profile-field">
          <label className="profile-field__label" htmlFor={ids.language}>
            {t('profile.language')}
          </label>
          <SelectField
            id={ids.language}
            label={t('profile.language')}
            value={draft.locale}
            choices={languageChoices}
            onChange={(locale) => onChange({ locale: locale as ProfileDraft['locale'] })}
          />
        </div>
      </div>
    </div>
  );
}
