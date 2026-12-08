// "Salvar descrição automaticamente" in Meu perfil (user request 2026-12-03): how long after the
// first change not yet saved a description being edited saves by itself, or only on Concluir
// (task/Description.tsx). Every save is a "mudou a descrição" in Registro, so each person picks the
// rhythm that suits them; 5 minutes until they do. Salvar saves it with the rest of the profile.
// One short hint under it, the full explanation behind its (?) (owner request 2026-12-03). The
// field is the app's searchable select (SelectField.tsx).
import {
  DEFAULT_DESCRIPTION_AUTOSAVE_MINUTES,
  DESCRIPTION_AUTOSAVE_MINUTES,
  type DescriptionAutosaveMinutes,
} from '@rr/shared';
import type { TFunction } from 'i18next';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpTip } from '../components/HelpTip.js';
import { SelectField, type SelectChoice } from '../components/SelectField.js';

/** The field's value for "only on Concluir", which has no number of minutes. */
const ONLY_ON_CONCLUIR = 'only-on-concluir';

function optionValue(minutes: DescriptionAutosaveMinutes): string {
  return minutes === null ? ONLY_ON_CONCLUIR : String(minutes);
}

function minutesOf(value: string): DescriptionAutosaveMinutes {
  if (value === ONLY_ON_CONCLUIR) return null;
  const minutes = DESCRIPTION_AUTOSAVE_MINUTES.find((choice) => String(choice) === value);
  return minutes ?? DEFAULT_DESCRIPTION_AUTOSAVE_MINUTES;
}

/** Every number of minutes offered, then "only on Concluir". */
function autosaveChoices(t: TFunction): SelectChoice[] {
  const everyFewMinutes = DESCRIPTION_AUTOSAVE_MINUTES.map((minutes) => ({
    value: optionValue(minutes),
    label: t('profile.descriptionAutosave.every', { count: minutes }),
  }));
  return [
    ...everyFewMinutes,
    { value: ONLY_ON_CONCLUIR, label: t('profile.descriptionAutosave.onlyOnConcluir') },
  ];
}

export function DescriptionAutosaveField({
  value,
  onChange,
}: {
  value: DescriptionAutosaveMinutes;
  onChange: (minutes: DescriptionAutosaveMinutes) => void;
}) {
  const { t } = useTranslation();
  const selectId = useId();
  const hintId = useId();
  return (
    <div className="profile-field profile-field--narrow">
      <span className="profile-field__label-row">
        <label className="profile-field__label" htmlFor={selectId}>
          {t('profile.descriptionAutosave.label')}
        </label>
        <HelpTip
          field={t('profile.descriptionAutosave.label')}
          text={t('profile.descriptionAutosave.help')}
        />
      </span>
      <SelectField
        id={selectId}
        label={t('profile.descriptionAutosave.label')}
        value={optionValue(value)}
        choices={autosaveChoices(t)}
        onChange={(chosen) => onChange(minutesOf(chosen))}
        describedBy={hintId}
      />
      <p className="profile-field__hint" id={hintId}>
        {t('profile.descriptionAutosave.hint')}
      </p>
    </div>
  );
}
