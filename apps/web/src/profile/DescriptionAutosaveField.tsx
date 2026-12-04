// "Salvar descrição automaticamente" in Meu perfil (user request 2026-12-03): how long after the
// first change not yet saved a description being edited saves by itself, or only on Concluir
// (task/Description.tsx). Every save is a "mudou a descrição" in Registro, so each person picks the
// rhythm that suits them; 5 minutes until they do. Salvar saves it with the rest of the profile.
// One short hint under it, the full explanation behind its (?) (owner request 2026-12-03).
import {
  DEFAULT_DESCRIPTION_AUTOSAVE_MINUTES,
  DESCRIPTION_AUTOSAVE_MINUTES,
  type DescriptionAutosaveMinutes,
} from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpTip } from '../components/HelpTip.js';
import { SelectBox } from '../components/SelectBox.js';

/** The select's value for "only on Concluir", which has no number of minutes. */
const ONLY_ON_CONCLUIR = 'only-on-concluir';

function optionValue(minutes: DescriptionAutosaveMinutes): string {
  return minutes === null ? ONLY_ON_CONCLUIR : String(minutes);
}

function minutesOf(value: string): DescriptionAutosaveMinutes {
  if (value === ONLY_ON_CONCLUIR) return null;
  const minutes = DESCRIPTION_AUTOSAVE_MINUTES.find((choice) => String(choice) === value);
  return minutes ?? DEFAULT_DESCRIPTION_AUTOSAVE_MINUTES;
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
      <SelectBox
        id={selectId}
        aria-describedby={hintId}
        value={optionValue(value)}
        onChange={(event) => onChange(minutesOf(event.target.value))}
      >
        {DESCRIPTION_AUTOSAVE_MINUTES.map((minutes) => (
          <option key={minutes} value={optionValue(minutes)}>
            {t('profile.descriptionAutosave.every', { count: minutes })}
          </option>
        ))}
        <option value={ONLY_ON_CONCLUIR}>{t('profile.descriptionAutosave.onlyOnConcluir')}</option>
      </SelectBox>
      <p className="profile-field__hint" id={hintId}>
        {t('profile.descriptionAutosave.hint')}
      </p>
    </div>
  );
}
