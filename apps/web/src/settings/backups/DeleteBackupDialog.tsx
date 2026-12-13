// Excluir on a backup in Configurações › Backup asks first, in the same small alert dialog as the
// other confirmations inside Configurações (TeamActions.tsx, ClearErrors.tsx), and says exactly
// what goes: this backup's file, from this server only. Copies already at S3 or SFTP stay there,
// since the app never deletes files at a destination (backups design, decision 3). The worker
// removes the file once the deletion is recorded.
import type { BackupRunResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { useModal } from '../../components/useModal.js';
import { keys } from '../../queries.js';
import { runWhenText } from './backupText.js';

export function DeleteBackupDialog({
  run,
  onClose,
}: {
  run: BackupRunResponse;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();
  const remove = useMutation({
    mutationFn: () => api.deleteBackupRun(run.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.backups });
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
          {t('settings.backups.deleteDialog.question', { when: runWhenText(run) })}
        </h2>
        <p className="modal__text" id={textId}>
          {t('settings.backups.deleteDialog.explanation', { file: run.fileName ?? '' })}
        </p>
        {remove.isError && (
          <p className="error-text" role="alert">
            {t('settings.backups.deleteDialog.failed', { message: remove.error.message })}
          </p>
        )}
      </div>
      <div className="modal__footer">
        <button type="button" className="button button--ghost" autoFocus onClick={onClose}>
          {t('dialog.cancel')}
        </button>
        <button
          type="button"
          className="button button--danger"
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
        >
          {t('settings.backups.deleteDialog.confirm')}
        </button>
      </div>
    </dialog>
  );
}
