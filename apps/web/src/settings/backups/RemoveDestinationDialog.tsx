// Remover on a backup destination (Configurações › Backup › S3 or SFTP): asks first, in the small
// alert dialog the other confirmations inside Configurações use (TeamActions.tsx), and says what
// happens: the next backups no longer go there, and the files already there stay (the app never
// deletes files at a destination).
import type { BackupDestinationResponse } from '@rr/shared';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { Trash } from '../../components/icons.js';
import { useModal } from '../../components/useModal.js';

export function RemoveDestinationButton({
  destination,
  name,
  onRemoved,
}: {
  destination: BackupDestinationResponse;
  name: string;
  onRemoved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [isAsking, setIsAsking] = useState(false);
  return (
    <>
      <button type="button" className="button button--outline" onClick={() => setIsAsking(true)}>
        <Trash />
        {t('settings.backups.editor.remove')}
      </button>
      {isAsking && (
        <RemoveDestinationDialog
          destination={destination}
          name={name}
          onRemoved={onRemoved}
          onClose={() => setIsAsking(false)}
        />
      )}
    </>
  );
}

function RemoveDestinationDialog({
  destination,
  name,
  onRemoved,
  onClose,
}: {
  destination: BackupDestinationResponse;
  name: string;
  onRemoved: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();
  const remove = useMutation({
    mutationFn: () => api.removeBackupDestination(destination.id),
    onSuccess: onRemoved,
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
          {t('settings.backups.editor.removeDialog.question', { name })}
        </h2>
        <p className="modal__text" id={textId}>
          {t('settings.backups.editor.removeDialog.explanation')}
        </p>
        {remove.isError && (
          <p className="error-text" role="alert">
            {t('settings.backups.editor.removeDialog.failed', { message: remove.error.message })}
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
          {t('settings.backups.editor.removeDialog.confirm')}
        </button>
      </div>
    </dialog>
  );
}
