// "Notificações do sistema", at the foot of the bell's panel: the person's switch for showing new
// notifications in the operating system's own notifications too (systemNotifications.ts).
//
// The switch shows on only when the person turned it on and this browser allows it, so a new
// browser (or the tunnel's address, which the browser treats as another site) starts off and one
// click there asks for permission. Turning it on shows one notification at once, so the person
// sees that the system lets them through; Windows can still silence the browser on its own.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Toggle } from '../components/Toggle.js';
import { usePreferences } from '../preferences.js';
import {
  askSystemPermission,
  showSystemNotification,
  systemPermission,
  type SystemPermission,
} from './systemNotifications.js';

/** The tag of the notification shown when the person turns them on; a second one replaces it. */
const TURNED_ON_TAG = 'system-notifications-turned-on';

export function SystemNotificationsToggle() {
  const { t } = useTranslation();
  const { preferences, update } = usePreferences();
  // Read when the panel opens: the person may have changed it in the site's settings meanwhile.
  const [permission, setPermission] = useState<SystemPermission>(() => systemPermission());
  const [hasJustTurnedOn, setHasJustTurnedOn] = useState(false);
  // The switch follows the click at once: the saved preference reaches React a moment later (the
  // query cache tells it after the click), and meanwhile the switch would flick back (as in
  // ColumnChooser). A new saved value, from here or from another tab, wins again.
  const saved = preferences.systemNotifications;
  const [isTurnedOn, setIsTurnedOn] = useState(saved);
  const [lastSaved, setLastSaved] = useState(saved);
  if (lastSaved !== saved) {
    setLastSaved(saved);
    setIsTurnedOn(saved);
  }
  const isOn = isTurnedOn && permission === 'granted';
  const isBlocked = permission === 'denied' || permission === 'unsupported';

  const turnOff = () => {
    setHasJustTurnedOn(false);
    setIsTurnedOn(false);
    update({ systemNotifications: false }, { immediate: true });
  };

  const turnOn = async () => {
    const answer = await askSystemPermission();
    setPermission(answer);
    if (answer !== 'granted') return;
    setIsTurnedOn(true);
    update({ systemNotifications: true }, { immediate: true });
    setHasJustTurnedOn(true);
    showSystemNotification(
      { title: t('app.name'), body: t('notifications.system.turnedOn') },
      TURNED_ON_TAG,
      () => {},
    );
  };

  const choose = (wantsOn: boolean) => {
    if (wantsOn) void turnOn();
    else turnOff();
  };

  return (
    <div className="bell__footer">
      <Toggle checked={isOn} disabled={isBlocked} onChange={choose}>
        {t('notifications.system.label')}
      </Toggle>
      {permission === 'denied' && <p className="bell__hint">{t('notifications.system.blocked')}</p>}
      {permission === 'unsupported' && (
        <p className="bell__hint">{t('notifications.system.unsupported')}</p>
      )}
      {isOn && hasJustTurnedOn && (
        <p className="bell__hint">{t('notifications.system.checkSystem')}</p>
      )}
    </div>
  );
}
