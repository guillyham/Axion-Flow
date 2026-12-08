// The profile fields both forms show: Fuso horário (Cargo, Na empresa desde, Telefone and Data de
// nascimento were taken out, user request 2026-11-29). Meu perfil (MyProfileDialog.tsx) puts them
// beside the name and email; Configurações › Usuários (settings/PersonEditor.tsx) shows them to
// admins under the person's other fields. Fuso horário is the app's searchable select
// (SelectField.tsx): typing finds a zone among the hundreds the browser knows.
import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import type { ProfileFieldsDraft } from './profileForm.js';

/** The IANA time zones this browser knows, by name. */
function knownTimeZones(): string[] {
  return Intl.supportedValuesOf('timeZone');
}

/** A zone as people read it: "America/Sao_Paulo" shows as "America/Sao Paulo". */
function timeZoneChoice(zone: string): SelectChoice {
  return { value: zone, label: zone.replaceAll('_', ' ') };
}

export function TimeZoneSelect({
  value,
  companyTimeZone,
  disabled,
  onChange,
  id,
  label,
}: {
  value: string;
  companyTimeZone: string;
  disabled?: boolean;
  onChange: (timeZone: string) => void;
  id?: string;
  /** The field's accessible name: its visible label's text. */
  label: string;
}) {
  const { t } = useTranslation();
  const zones = useMemo(knownTimeZones, []);
  // A zone saved elsewhere that this browser does not list still shows as chosen.
  const offered = value === '' || zones.includes(value) ? zones : [value, ...zones];
  // The empty value follows the company's zone, whatever it becomes.
  const choices = [
    { value: '', label: t('profile.companyTimeZone', { zone: companyTimeZone }) },
    ...offered.map(timeZoneChoice),
  ];
  return (
    <SelectField
      id={id}
      label={label}
      value={value}
      choices={choices}
      disabled={disabled}
      onChange={onChange}
    />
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
          label={t('profile.timeZone')}
          value={draft.timeZone}
          companyTimeZone={companyTimeZone}
          disabled={disabled}
          onChange={(timeZone) => onChange({ timeZone })}
        />
      </div>
    </>
  );
}
