// "Backups neste servidor" at the bottom of Configurações › Backup (owner's layout, 2026-12-13):
// the backups whose file is on this server, newest first, with when, size, what is in it, how
// each copy went, Baixar and Excluir. Baixar is a plain link: the browser streams the file to disk
// (it can be gigabytes) and the server records the download. Excluir asks first
// (DeleteBackupDialog.tsx). A backup made with an older key says so: it needs that key to open
// (backups design, "Encryption key").
import type { BackupOverview, BackupRunResponse } from '@rr/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { backupDownloadUrl } from '../../api.js';
import { Download, Trash } from '../../components/icons.js';
import { formatFileSize } from '../../task/fileSize.js';
import { HelpButton } from '../SectionHeader.js';
import { IconAction } from '../RowActions.js';
import { shortPublicKey } from './backupKey.js';
import { contentsText, copyTexts, runWhenText } from './backupText.js';
import { DeleteBackupDialog } from './DeleteBackupDialog.js';

export function BackupList({ overview }: { overview: BackupOverview }) {
  const { t } = useTranslation();
  const [deleting, setDeleting] = useState<BackupRunResponse | null>(null);
  const title = t('settings.backups.list.title');

  return (
    <section className="backup-list" aria-label={title}>
      <div className="backup-section__header">
        <h4 className="backup-section__title">{title}</h4>
        <HelpButton topic={title}>{t('settings.backups.list.help')}</HelpButton>
      </div>
      {overview.runs.length === 0 ? (
        <p className="backup-card backup-list__empty">{t('settings.backups.list.empty')}</p>
      ) : (
        <div className="settings-table-frame backup-list__frame">
          <table className="settings-table backup-list__table">
            <thead>
              <tr>
                <th scope="col">{t('settings.backups.list.when')}</th>
                <th scope="col">{t('settings.backups.list.size')}</th>
                <th scope="col">{t('settings.backups.list.contents')}</th>
                <th scope="col">{t('settings.backups.list.copies')}</th>
                <th scope="col" className="backup-list__actions-heading">
                  <span className="visually-hidden">{t('settings.backups.list.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {overview.runs.map((run) => (
                <BackupRow
                  key={run.id}
                  run={run}
                  overview={overview}
                  onDelete={() => setDeleting(run)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {deleting && <DeleteBackupDialog run={deleting} onClose={() => setDeleting(null)} />}
    </section>
  );
}

function BackupRow({
  run,
  overview,
  onDelete,
}: {
  run: BackupRunResponse;
  overview: BackupOverview;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const when = runWhenText(run);
  const copies = copyTexts(t, run, overview.destinations);
  const savedKey = overview.settings.publicKey;
  const isOlderKey = run.publicKey !== null && savedKey !== null && run.publicKey !== savedKey;

  return (
    <tr className="settings-table__row">
      <td>
        <span className="backup-list__when">{when}</span>
        {isOlderKey && (
          <span
            className="backup-list__older-key"
            title={t('settings.backups.list.olderKeyHint', { key: shortPublicKey(run.publicKey!) })}
          >
            {t('settings.backups.list.olderKey')}
          </span>
        )}
      </td>
      <td>{run.sizeBytes === null ? '' : formatFileSize(run.sizeBytes)}</td>
      <td>{contentsText(t, run)}</td>
      <td>
        {copies.length === 0 ? (
          <span className="backup-list__no-copies">{t('settings.backups.list.noCopies')}</span>
        ) : (
          <span className="backup-list__copies">
            {copies.map((copy) => (
              <span
                key={copy.destinationId}
                className="backup-list__copy"
                data-failed={copy.failure !== null}
                title={copy.failure ?? undefined}
              >
                {copy.text}
              </span>
            ))}
          </span>
        )}
      </td>
      <td className="backup-list__actions">
        <a
          className="icon-button row-action"
          href={backupDownloadUrl(run.id)}
          download={run.fileName ?? undefined}
          aria-label={t('settings.backups.list.downloadOf', { when })}
          title={t('settings.backups.list.download')}
        >
          <Download />
        </a>
        <IconAction
          icon={<Trash />}
          word={t('settings.backups.list.delete')}
          label={t('settings.backups.list.deleteOf', { when })}
          isDanger
          onClick={onDelete}
        />
      </td>
    </tr>
  );
}
