// The bar under "Fazendo backup…" in Configurações › Backup (owner, 2026-12-16: a backup of several
// minutes looked stuck): how much is done, which step it is at and how much of that step is
// written. It moves with the overview, asked for again every 3 s while a backup runs. The first
// backup has no earlier one to estimate the database by: until that step ends the bar only says
// work goes on, and the size written keeps growing.
import type { BackupProgress } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { formatFileSize } from '../../task/fileSize.js';

export function BackupProgressBar({ progress }: { progress: BackupProgress }) {
  const { t } = useTranslation();
  const { percent, writtenBytes, expectedBytes } = progress;
  const written = formatFileSize(writtenBytes);
  const amount =
    expectedBytes === null
      ? written
      : t('settings.backups.progress.amount', {
          written,
          expected: formatFileSize(expectedBytes),
        });
  const step = t('settings.backups.progress.step', {
    number: progress.stageNumber,
    count: progress.stageCount,
    stage: t(`settings.backups.progress.stages.${progress.stage}`),
  });

  return (
    <div className="backup-progress">
      <div
        className="backup-progress__track"
        role="progressbar"
        aria-label={t('settings.backups.progress.label')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
        aria-valuetext={percent === null ? step : `${percent}% · ${step}`}
      >
        <span
          className="backup-progress__fill"
          data-unknown={percent === null}
          style={percent === null ? undefined : { width: `${percent}%` }}
        />
      </div>
      <p className="backup-progress__text">
        <span>
          {step} · {amount}
        </span>
        {percent !== null && <span className="backup-progress__percent">{percent}%</span>}
      </p>
    </div>
  );
}
