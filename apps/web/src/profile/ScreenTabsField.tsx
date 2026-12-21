// "Abrir telas em abas" in Meu perfil (owner idea 2026-12-21): with it on, every screen the person
// opens (Equipes, a person, a project…) also gets a tab on the strip (screen-tabs/). Off until the
// person turns it on. An on/off switch, explained behind its (?) only; Salvar saves it with the
// rest of the profile, and turning it off closes the screen tabs (MyProfileDialog.tsx).
import { useTranslation } from 'react-i18next';
import { HelpTip } from '../components/HelpTip.js';
import { Toggle } from '../components/Toggle.js';

export function ScreenTabsField({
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
        {t('profile.screenTabs.label')}
      </Toggle>
      <HelpTip field={t('profile.screenTabs.label')} text={t('profile.screenTabs.help')} />
    </div>
  );
}
