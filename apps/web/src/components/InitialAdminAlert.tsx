// The top bar's "!" while the install's initial `admin` / `admin` user is still active (owner
// decision, 2026-12-07; apps/api/src/initial-admin.ts). Anyone could log in with it, so it stays
// in sight until it is deactivated; a click opens Configurações › Usuários, where that is done.
// The API sends `initialAdminActive` only to people who can deactivate users.
import { useTranslation } from 'react-i18next';
import type { Me } from '../api.js';
import { useOpenCompanySettings } from '../settings/CompanySettingsDialog.js';

export function InitialAdminAlert({ me }: { me: Me }) {
  const { t } = useTranslation();
  const openCompanySettings = useOpenCompanySettings();
  if (!me.initialAdminActive) return null;
  const message = t('initialAdmin.alert');
  return (
    <button
      type="button"
      className="initial-admin-alert"
      aria-label={message}
      title={message}
      aria-haspopup="dialog"
      onClick={() => openCompanySettings('users')}
    >
      <span aria-hidden="true">!</span>
    </button>
  );
}
