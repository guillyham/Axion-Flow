// The top bar's "!" while install.sh's `admin` / `admin` setup account exists (owner
// decision, 2026-12-07; apps/api/src/initial-admin.ts). Anyone could log in with it, so it stays
// in sight until it is deleted (Excluir); a click opens Configurações › Usuários, where that is done.
// `setupAccountExists` is true only for whoever may delete it: their Desativar pessoas reaches it.
import { useTranslation } from 'react-i18next';
import type { Me } from '../api.js';
import { useOpenCompanySettings } from '../settings/CompanySettingsDialog.js';

export function InitialAdminAlert({ me }: { me: Me }) {
  const { t } = useTranslation();
  const openCompanySettings = useOpenCompanySettings();
  if (!me.setupAccountExists) return null;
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
