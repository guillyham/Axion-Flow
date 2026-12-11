// "Fechar janelas ao clicar fora" in Meu perfil (owner request 2026-12-11): whether a click on the
// dimmed area around a modal closes it (components/useModal.ts). Off until the person turns it on.
// An on/off switch, explained behind its (?) only; Salvar saves it with the rest of the profile.
import { useTranslation } from 'react-i18next';
import { HelpTip } from '../components/HelpTip.js';
import { Toggle } from '../components/Toggle.js';

export function OutsideClickField({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (isOn: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="profile-field__label-row">
      <Toggle checked={value} onChange={onChange}>
        {t('profile.outsideClick.label')}
      </Toggle>
      <HelpTip field={t('profile.outsideClick.label')} text={t('profile.outsideClick.help')} />
    </div>
  );
}
