// The top bar's "!" for backups (backups design, "Alerts"), like InitialAdminAlert: shown to an
// administrator while backups are not set up (no key, or off), late (no good backup within the
// schedule's longest gap plus a day: this also catches a worker that stopped), or failed (the last
// backup or one of its copies). `/auth/me` computes `backupProblem` for administrators only; a
// click opens Configurações › Backup, where it is put right. The "!" is styled text, not an emoji.
import { useTranslation } from 'react-i18next';
import type { Me } from '../api.js';
import { useOpenCompanySettings } from '../settings/CompanySettingsDialog.js';

export function BackupAlert({ me }: { me: Me }) {
  const { t } = useTranslation();
  const openCompanySettings = useOpenCompanySettings();
  if (!me.backupProblem) return null;
  const message = t(`settings.backups.alert.${me.backupProblem}`);
  return (
    <button
      type="button"
      className="initial-admin-alert backup-alert"
      data-problem={me.backupProblem}
      aria-label={message}
      title={message}
      aria-haspopup="dialog"
      onClick={() => openCompanySettings('backups')}
    >
      <span aria-hidden="true">!</span>
    </button>
  );
}
