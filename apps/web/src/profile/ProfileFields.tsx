// The profile fields both forms show: Fuso horário (Cargo, Na empresa desde, Telefone and Data de
// nascimento were taken out, user request 2026-11-29). Meu perfil (MyProfileDialog.tsx) puts them
// beside the name and email; Configurações › Usuários (settings/PersonEditor.tsx) shows them to
// admins under the person's other fields.
import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { SelectBox } from '../components/SelectBox.js';
import type { ProfileFieldsDraft } from './profileForm.js';

/** The IANA time zones this browser knows, by name. */
function knownTimeZones(): string[] {
  return Intl.supportedValuesOf('timeZone');
}

export function TimeZoneSelect({
  value,
  companyTimeZone,
  disabled,
  onChange,
  ...labelled
}: {
  value: string;
  companyTimeZone: string;
  disabled?: boolean;
  onChange: (timeZone: string) => void;
  id?: string;
  'aria-label'?: string;
}) {
  const { t } = useTranslation();
  const zones = useMemo(knownTimeZones, []);
  // A zone saved elsewhere that this browser does not list still shows as chosen.
  const offered = value === '' || zones.includes(value) ? zones : [value, ...zones];
  return (
    <SelectBox
      {...labelled}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{t('profile.companyTimeZone', { zone: companyTimeZone })}</option>
      {offered.map((zone) => (
        <option key={zone} value={zone}>
          {zone.replaceAll('_', ' ')}
        </option>
      ))}
    </SelectBox>
  );
}

export function ProfileFields({
  draft,
  companyTimeZone,
  disabled,
  onChange,
}: {
  draft: ProfileFieldsDraft;
  companyTimeZone: string;
  disabled?: boolean;
  onChange: (fields: Partial<ProfileFieldsDraft>) => void;
}) {
  const { t } = useTranslation();
  const timeZoneId = useId();
  return (
    <>
      <div className="profile-field">
        <label className="profile-field__label" htmlFor={timeZoneId}>
          {t('profile.timeZone')}
        </label>
        <TimeZoneSelect
          id={timeZoneId}
          value={draft.timeZone}
          companyTimeZone={companyTimeZone}
          disabled={disabled}
          onChange={(timeZone) => onChange({ timeZone })}
        />
      </div>
    </>
  );
}
