// The status under the settings of Configurações › Backup (owner's layout, 2026-12-13) and Fazer
// backup agora. A backup waiting or running says so on a line of its own ("Backup na fila…",
// "Fazendo backup…"), with a bar of how far it has got (BackupProgressBar.tsx); "Último backup: 13/12/2026 02:30 · ok · S3: ok · SFTP: falhou" is always
// the last FINISHED one, with its result and each copy's, and every failure's reason written out
// in pt-BR (not only in a tooltip). The button needs a saved key (the server says
// `public_key_required` otherwise) and waits, as "Fazendo backup…", while a backup waits or runs;
// the overview follows it by itself (queries.ts). On a restored copy it waits for "Ativar backups
// neste servidor" (the server says `backups_paused`).
import type { BackupOverview, BackupRunResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { keys } from '../../queries.js';
import { BackupProgressBar } from './BackupProgressBar.js';
import { backupErrorText, copyTexts, runWhenText } from './backupText.js';

/**
 * The newest backup that finished: `lastRun` when it has, else the newest kept on this server.
 * While one waits or runs the API's `lastRun` is that one, and `runs` holds only the backups made
 * well, so a failure before the one now going is not shown here (the top bar's "!" still says it).
 */
export function lastFinishedRun(overview: BackupOverview): BackupRunResponse | null {
  const last = overview.lastRun;
  if (last?.status === 'succeeded' || last?.status === 'failed') return last;
  return overview.runs[0] ?? null;
}

/** Why Fazer backup agora cannot be pressed, as its hint's key; null when it can. */
function reasonNotToBackUp(overview: BackupOverview): 'runNeedsKey' | 'runPaused' | null {
  if (overview.settings.publicKey === null) return 'runNeedsKey';
  if (overview.isRestoredCopy) return 'runPaused';
  return null;
}

export function LastBackupStatus({ overview }: { overview: BackupOverview }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const going = overview.lastRun;
  const goingStatus =
    going?.status === 'queued' || going?.status === 'running' ? going.status : null;
  const finished = lastFinishedRun(overview);
  const whyNot = reasonNotToBackUp(overview);
  const request = useMutation({
    mutationFn: () => api.requestBackupRun(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.backups }),
  });

  return (
    <div className="backup-status">
      <div className="backup-status__text" role="status">
        {goingStatus !== null && (
          <p className="backup-status__going">
            {t(`settings.backups.status.going.${goingStatus}`)}
          </p>
        )}
        {finished === null ? (
          <p className="backup-status__line">{t('settings.backups.status.none')}</p>
        ) : (
          <FinishedRun run={finished} overview={overview} />
        )}
      </div>
      <div className="backup-status__run">
        <button
          type="button"
          className="button"
          title={whyNot === null ? undefined : t(`settings.backups.${whyNot}`)}
          disabled={whyNot !== null || goingStatus !== null || request.isPending}
          onClick={() => request.mutate()}
        >
          {goingStatus !== null || request.isPending
            ? t('settings.backups.running')
            : t('settings.backups.runNow')}
        </button>
        {request.error && (
          <span className="error-text" role="alert">
            {t('settings.backups.requestFailed', { message: request.error.message })}
          </span>
        )}
      </div>
      {overview.progress && <BackupProgressBar progress={overview.progress} />}
    </div>
  );
}

/** "Último backup: … · ok · S3: ok", then the reason of each failure. */
function FinishedRun({ run, overview }: { run: BackupRunResponse; overview: BackupOverview }) {
  const { t } = useTranslation();
  const copies = copyTexts(t, run, overview.destinations);
  const failures = copies.filter((copy) => copy.failure !== null);
  return (
    <>
      <p className="backup-status__line">
        <span>{t('settings.backups.status.line', { when: runWhenText(run) })}</span>
        <span className="backup-status__state" data-status={run.status}>
          {t(`settings.backups.runStatus.${run.status}`)}
        </span>
        {copies.map((copy) => (
          <span
            key={copy.destinationId}
            className="backup-status__copy"
            data-failed={copy.failure !== null}
          >
            {copy.text}
          </span>
        ))}
      </p>
      {run.status === 'failed' && (
        <p className="error-text backup-status__failure">
          {t('settings.backups.status.failure', { reason: backupErrorText(t, run.errorCode) })}
        </p>
      )}
      {failures.length > 0 && (
        <ul className="error-text backup-status__failure">
          {failures.map((copy) => (
            <li key={copy.destinationId}>
              {t('settings.backups.status.copyFailure', {
                destination: copy.name,
                reason: copy.failure,
              })}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
