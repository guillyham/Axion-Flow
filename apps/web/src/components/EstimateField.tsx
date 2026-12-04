// Estimativa: hours and minutes ("1:30") and, beside it, Contínua (an ongoing task). An
// ongoing task has no time limit, so ticking Contínua clears the estimate and disables its box.
// Used by the new-task form and by Tempo trabalhado on the task screen; the text is kept by the
// caller, since a half-typed estimate is not a number yet. The box is an HoursField: "0830" shows
// "08:30" as it is typed.
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { parseEstimate } from '../task/estimate.js';
import { HoursField } from '../time/HoursField.js';
import { Toggle } from './Toggle.js';

export function EstimateField({
  inputId,
  text,
  isOngoing,
  onChange,
}: {
  /** The id of the hours:minutes box, for the label that names it. */
  inputId: string;
  text: string;
  isOngoing: boolean;
  onChange: (text: string, isOngoing: boolean) => void;
}) {
  const { t } = useTranslation();
  const problemId = useId();
  const isInvalid = !isOngoing && parseEstimate(text) === 'invalid';
  return (
    <span className="estimate-field">
      <HoursField
        id={inputId}
        className="input estimate-field__input"
        placeholder={t('estimate.placeholder')}
        value={text}
        disabled={isOngoing}
        aria-invalid={isInvalid || undefined}
        aria-describedby={isInvalid ? problemId : undefined}
        onValueChange={(nextText) => onChange(nextText, false)}
      />
      <Toggle
        className="estimate-field__ongoing"
        checked={isOngoing}
        onChange={(isOn) => onChange('', isOn)}
      >
        {t('estimate.ongoing')}
      </Toggle>
      {isInvalid && (
        <span className="estimate-field__problem" id={problemId}>
          {t('estimate.invalid')}
        </span>
      )}
    </span>
  );
}
