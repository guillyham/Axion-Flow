// "Botão do meio numa aba" in Meu perfil (owner request 2026-12-10): what a middle-button click on
// a task tab does (components/tabMiddleClick.ts). "Fecha a aba" (the default) closes it as its ×
// does; "Abre numa nova aba do navegador" keeps what the click did before the choice existed. The
// same two-option switch as "Ao abrir uma tarefa", explained behind its (?) only, with no line of
// text under it; Salvar saves it with the rest of the profile.
import { TAB_MIDDLE_CLICK_CHOICES, type TabMiddleClickChoice } from '@rr/shared';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpTip } from '../components/HelpTip.js';

export function TabMiddleClickField({
  value,
  onChange,
}: {
  value: TabMiddleClickChoice;
  onChange: (choice: TabMiddleClickChoice) => void;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  return (
    <div className="profile-field profile-opening">
      <span className="profile-field__label-row">
        <span className="profile-field__label" id={labelId}>
          {t('profile.tabMiddleClick.label')}
        </span>
        <HelpTip
          field={t('profile.tabMiddleClick.label')}
          text={t('profile.tabMiddleClick.help')}
        />
      </span>
      <div className="segmented" role="group" aria-labelledby={labelId}>
        {TAB_MIDDLE_CLICK_CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            className="segmented__option"
            aria-pressed={value === choice}
            onClick={() => onChange(choice)}
          >
            {t(`profile.tabMiddleClick.${choice}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
