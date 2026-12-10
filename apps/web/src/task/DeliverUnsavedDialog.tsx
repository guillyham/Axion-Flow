// Asked when a delivery would end the description's editing with changes not saved yet (owner
// request 2026-12-09): a finished task's description is locked, so those changes could not be
// saved after. "Entregar sem salvar" drops them and delivers; "Continuar editando" goes back to
// the editor as it was left. It follows the Apagar confirmation's look (DeleteTaskDialog); Esc
// here means "Continuar editando".
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useModal } from '../components/useModal.js';

export function DeliverUnsavedDialog({
  onKeepEditing,
  onDeliver,
}: {
  onKeepEditing: () => void;
  onDeliver: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onKeepEditing);
  const headingId = useId();

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small"
      role="alertdialog"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <div className="modal__body">
        <h2 className="modal__title" id={headingId}>
          {t('deliverUnsaved.question')}
        </h2>
      </div>
      <div className="modal__footer">
        <button type="button" className="button button--ghost" autoFocus onClick={onKeepEditing}>
          {t('deliverUnsaved.keepEditing')}
        </button>
        <button type="button" className="button button--danger" onClick={onDeliver}>
          {t('deliverUnsaved.deliver')}
        </button>
      </div>
    </dialog>
  );
}
