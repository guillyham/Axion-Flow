// "Gerar outra chave" in the key step of Configurações › Backup asks first, in the small alert
// dialog the confirmations inside Configurações use: the axion-flow-backup-key.txt just downloaded
// does not open the backups of the new key, so only the new file is to be kept.
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useModal } from '../../components/useModal.js';
import { BACKUP_KEY_FILE_NAME } from './backupKey.js';

export function AnotherKeyDialog({
  onConfirm,
  onClose,
}: {
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();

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
          {t('settings.backups.key.anotherDialog.question')}
        </h2>
        <p className="modal__text" id={textId}>
          {t('settings.backups.key.anotherDialog.explanation', { file: BACKUP_KEY_FILE_NAME })}
        </p>
      </div>
      <div className="modal__footer">
        <button type="button" className="button button--ghost" autoFocus onClick={onClose}>
          {t('dialog.cancel')}
        </button>
        <button type="button" className="button" onClick={onConfirm}>
          {t('settings.backups.key.anotherDialog.confirm')}
        </button>
      </div>
    </dialog>
  );
}
