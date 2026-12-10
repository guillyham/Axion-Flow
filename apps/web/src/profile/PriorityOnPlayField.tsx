// "Play em Por prioridade" in Meu perfil (owner request 2026-12-10): what play does to the person's
// own order on Eu › Tarefas para mim › Por prioridade. "Fica em primeiro" (the default): play puts
// the task first and it stays first after pause. "Volta ao lugar": it shows first only while its
// play runs. The same two-option switch as "Ao abrir uma tarefa"; Salvar saves it with the rest of
// the profile. Eu's sort bar offers the same choice next to "Por prioridade".
import { PRIORITY_ON_PLAY_CHOICES, type PriorityOnPlayChoice } from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpTip } from '../components/HelpTip.js';

export function PriorityOnPlayField({
  value,
  onChange,
}: {
  value: PriorityOnPlayChoice;
  onChange: (choice: PriorityOnPlayChoice) => void;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  const hintId = useId();
  return (
    <div className="profile-field profile-opening">
      <span className="profile-field__label-row">
        <span className="profile-field__label" id={labelId}>
          {t('profile.priorityOnPlay.label')}
        </span>
        <HelpTip
          field={t('profile.priorityOnPlay.label')}
          text={t('profile.priorityOnPlay.help')}
        />
      </span>
      <div className="segmented" role="group" aria-labelledby={labelId} aria-describedby={hintId}>
        {PRIORITY_ON_PLAY_CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            className="segmented__option"
            aria-pressed={value === choice}
            onClick={() => onChange(choice)}
          >
            {t(`profile.priorityOnPlay.${choice}`)}
          </button>
        ))}
      </div>
      <p className="profile-field__hint" id={hintId}>
        {t('profile.priorityOnPlay.hint')}
      </p>
    </div>
  );
}
