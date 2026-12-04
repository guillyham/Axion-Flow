// "Ao abrir uma tarefa" in Meu perfil (owner decision 2026-12-03): a click on a task always opens
// it as a tab; this chooses whether the click goes to that tab or stays on the current screen
// while the tab joins the strip (task/taskNavigation.ts). A two-option switch in the app's
// segmented look; Salvar saves it with the rest of the profile. One short hint under it, the full
// explanation behind its (?) (owner request 2026-12-03: no walls of text in Meu perfil).
import { TASK_OPENING_CHOICES, type TaskOpeningChoice } from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpTip } from '../components/HelpTip.js';

export function TaskOpeningField({
  value,
  onChange,
}: {
  value: TaskOpeningChoice;
  onChange: (choice: TaskOpeningChoice) => void;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  const hintId = useId();
  return (
    <div className="profile-field profile-opening">
      <span className="profile-field__label-row">
        <span className="profile-field__label" id={labelId}>
          {t('profile.openTasksIn.label')}
        </span>
        <HelpTip field={t('profile.openTasksIn.label')} text={t('profile.openTasksIn.help')} />
      </span>
      <div className="segmented" role="group" aria-labelledby={labelId} aria-describedby={hintId}>
        {TASK_OPENING_CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            className="segmented__option"
            aria-pressed={value === choice}
            onClick={() => onChange(choice)}
          >
            {t(`profile.openTasksIn.${choice}`)}
          </button>
        ))}
      </div>
      <p className="profile-field__hint" id={hintId}>
        {t('profile.openTasksIn.hint')}
      </p>
    </div>
  );
}
