// The third step of Restaurar backup: the file goes up and is checked, each with its bar; then what
// is in it beside what is here now, what to restore, what is lost, and Restaurar.
import type { RestoreStateResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { formatFileSize } from '../../../task/fileSize.js';
import type { BackupToRestore } from './backupToRestore.js';
import { ConfirmRestore } from './ConfirmRestore.js';
import { useRestoreOnServer, type RestoreOnServer } from './useRestoreOnServer.js';

export function CheckStep({
  backup,
  onStarted,
}: {
  backup: BackupToRestore;
  onStarted: () => void;
}) {
  const { t } = useTranslation();
  const onServer = useRestoreOnServer(backup);
  const { state, error, tryAgain } = onServer;

  if (error !== null || state?.phase === 'refused') {
    return (
      <>
        <p className="error-text" role="alert">
          {error !== null
            ? t('settings.backups.restore.check.failed', { message: error.message })
            : t(`settings.backups.restore.problems.${state!.refusal ?? 'check_failed'}`)}
        </p>
        <div className="backup-actions">
          <button type="button" className="button button--outline" onClick={tryAgain}>
            {t('app.retry')}
          </button>
        </div>
      </>
    );
  }
  if (state?.phase === 'ready') {
    return <ConfirmRestore state={state} onStarted={onStarted} keep={onServer.keep} />;
  }
  return <Going backup={backup} onServer={onServer} />;
}

/** Sending, then checking: one bar at a time. */
function Going({ backup, onServer }: { backup: BackupToRestore; onServer: RestoreOnServer }) {
  const { t } = useTranslation();
  const { state, sentBytes } = onServer;
  const isChecking = state?.phase === 'checking';
  const percent = percentOf(state, sentBytes, backup.file.size);
  const label = t(`settings.backups.restore.check.${isChecking ? 'checking' : 'sending'}`);
  const amount = isChecking
    ? null
    : t('settings.backups.progress.amount', {
        written: formatFileSize(sentBytes),
        expected: formatFileSize(backup.file.size),
      });
  return (
    <>
      <div className="backup-progress">
        <div
          className="backup-progress__track"
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <span className="backup-progress__fill restore-fill" style={{ width: `${percent}%` }} />
        </div>
        <p className="backup-progress__text">
          <span>
            {label}
            {amount !== null && ` · ${amount}`}
          </span>
          <span className="backup-progress__percent">{percent}%</span>
        </p>
      </div>
      <p className="backup-hint">{t('settings.backups.restore.check.stayHere')}</p>
    </>
  );
}

function percentOf(state: RestoreStateResponse | null, sentBytes: number, size: number): number {
  if (state?.phase === 'checking') return state.percent ?? 0;
  return Math.floor((sentBytes / size) * 100);
}
