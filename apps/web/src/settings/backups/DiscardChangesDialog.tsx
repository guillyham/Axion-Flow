// Trocar chave with unsaved edits in Configurações › Backup's settings asks first: the key step
// opens in place of the tab, so the edits would be lost. The small alert dialog the confirmations
// inside Configurações use.
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useModal } from '../../components/useModal.js';

export function DiscardChangesDialog({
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
          {t('settings.backups.discardDialog.question')}
        </h2>
        <p className="modal__text" id={textId}>
          {t('settings.backups.discardDialog.explanation')}
        </p>
      </div>
      <div className="modal__footer">
        <button type="button" className="button button--ghost" autoFocus onClick={onClose}>
          {t('dialog.cancel')}
        </button>
        <button type="button" className="button button--danger" onClick={onConfirm}>
          {t('settings.backups.discardDialog.confirm')}
        </button>
      </div>
    </dialog>
  );
}
