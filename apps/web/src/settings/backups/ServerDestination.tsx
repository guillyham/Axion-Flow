// Este servidor, opened from its destination button in Configurações › Backup: every backup stays
// on this server's backup volume, always (so it has no settings to change); this says how much
// room the backups use and how much is free (backups design, "Destinations").
import type { BackupOverview } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { formatFileSize } from '../../task/fileSize.js';
import { BackupScreenFrame } from './BackupScreenFrame.js';

export function ServerDestination({
  overview,
  onBack,
}: {
  overview: BackupOverview;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const space = overview.serverSpace;
  return (
    <BackupScreenFrame
      title={t('settings.backups.server.title')}
      help={t('settings.backups.server.intro')}
      onBack={onBack}
    >
      <div className="backup-card backup-server">
        <p className="backup-hint">{t('settings.backups.server.intro')}</p>
        {space === null ? (
          <p className="error-text" role="alert">
            {t('settings.backups.server.unknown')}
          </p>
        ) : (
          <dl className="backup-server__space">
            <div>
              <dt>{t('settings.backups.server.used')}</dt>
              <dd>{formatFileSize(space.usedBytes)}</dd>
            </div>
            <div>
              <dt>{t('settings.backups.server.free')}</dt>
              <dd>{formatFileSize(space.freeBytes)}</dd>
            </div>
          </dl>
        )}
      </div>
    </BackupScreenFrame>
  );
}
