// "Último backup: 13/12/2026 02:30 · Concluído · S3: ok · SFTP: falhou" and Fazer backup agora,
// under the settings of Configurações › Backup (owner's layout, 2026-12-13). The newest backup is
// shown whatever became of it: waiting (Na fila), running, done or failed with the reason in pt-BR.
// The button needs a saved key (the server says `public_key_required` otherwise) and waits, as
// "Fazendo backup…", while a backup waits or runs; the overview follows it by itself (queries.ts).
import type { BackupOverview } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { keys } from '../../queries.js';
import { backupErrorText, copyTexts, runWhenText } from './backupText.js';

export function LastBackupStatus({ overview }: { overview: BackupOverview }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const run = overview.lastRun;
  const hasKey = overview.settings.publicKey !== null;
  const isGoing = run?.status === 'queued' || run?.status === 'running';
  const request = useMutation({
    mutationFn: () => api.requestBackupRun(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.backups }),
  });

  return (
    <div className="backup-status">
      <div className="backup-status__text" role="status">
        {run === null ? (
          <p className="backup-status__line">{t('settings.backups.status.none')}</p>
        ) : (
          <>
            <p className="backup-status__line">
              <span>{t('settings.backups.status.line', { when: runWhenText(run) })}</span>
              <span className="backup-status__state" data-status={run.status}>
                {t(`settings.backups.runStatus.${run.status}`)}
              </span>
              {copyTexts(t, run, overview.destinations).map((copy) => (
                <span
                  key={copy.destinationId}
                  className="backup-status__copy"
                  title={copy.failure ?? undefined}
                >
                  {copy.text}
                </span>
              ))}
            </p>
            {run.status === 'failed' && (
              <p className="error-text backup-status__failure">
                {t('settings.backups.status.failure', {
                  reason: backupErrorText(t, run.errorCode),
                })}
              </p>
            )}
          </>
        )}
      </div>
      <div className="backup-status__run">
        <button
          type="button"
          className="button"
          title={hasKey ? undefined : t('settings.backups.runNeedsKey')}
          disabled={!hasKey || isGoing || request.isPending}
          onClick={() => request.mutate()}
        >
          {isGoing || request.isPending
            ? t('settings.backups.running')
            : t('settings.backups.runNow')}
        </button>
        {request.error && (
          <span className="error-text" role="alert">
            {t('settings.saveFailed', { message: request.error.message })}
          </span>
        )}
      </div>
    </div>
  );
}
