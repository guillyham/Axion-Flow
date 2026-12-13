// The notice at the top of Configurações › Backup when the database was restored or copied from
// another server (ruling R21): its backup settings were made there, so backups are paused here,
// never writing into the original server's destinations. "Ativar backups neste servidor" asks
// first, in the small alert dialog the other confirmations inside Configurações use
// (DeleteBackupDialog.tsx): the destinations stay as they are, so they are checked before.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { Warning } from '../../components/icons.js';
import { useModal } from '../../components/useModal.js';
import { keys } from '../../queries.js';

export function RestoredCopyNotice() {
  const { t } = useTranslation();
  const [isAsking, setIsAsking] = useState(false);
  return (
    <div className="backup-paused" role="alert">
      <Warning />
      <div className="backup-paused__body">
        <p className="backup-paused__title">{t('settings.backups.restoredCopy.title')}</p>
        <p className="backup-paused__text">{t('settings.backups.restoredCopy.text')}</p>
        <button
          type="button"
          className="button"
          data-opener="adopt"
          onClick={() => setIsAsking(true)}
        >
          {t('settings.backups.restoredCopy.adopt')}
        </button>
      </div>
      {isAsking && <AdoptInstallationDialog onClose={() => setIsAsking(false)} />}
    </div>
  );
}

function AdoptInstallationDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();
  const adopt = useMutation({
    mutationFn: () => api.adoptBackupInstallation(),
    onSuccess: async () => {
      // The tab and the top bar's "!" both change.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.backups }),
        queryClient.invalidateQueries({ queryKey: keys.me }),
      ]);
      onClose();
    },
  });

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small"
      role="alertdialog"
      aria-labelledby={headingId}
      aria-describedby={textId}
      onCancel={modal.onCancel}
    >
      <div className="modal__body">
        <h2 className="modal__title" id={headingId}>
          {t('settings.backups.restoredCopy.dialog.question')}
        </h2>
        <div id={textId}>
          <p className="modal__text">{t('settings.backups.restoredCopy.dialog.destinations')}</p>
          <p className="modal__text">{t('settings.backups.restoredCopy.dialog.list')}</p>
        </div>
        {adopt.isError && (
          <p className="error-text" role="alert">
            {t('settings.backups.restoredCopy.dialog.failed', { message: adopt.error.message })}
          </p>
        )}
      </div>
      <div className="modal__footer">
        <button type="button" className="button button--ghost" autoFocus onClick={onClose}>
          {t('dialog.cancel')}
        </button>
        <button
          type="button"
          className="button"
          disabled={adopt.isPending}
          onClick={() => adopt.mutate()}
        >
          {t('settings.backups.restoredCopy.dialog.confirm')}
        </button>
      </div>
    </dialog>
  );
}
