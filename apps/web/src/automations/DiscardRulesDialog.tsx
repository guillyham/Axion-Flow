// Asked when board Configurações is closed (×, Esc) with changes not saved yet: rule changes in
// Automações, or (with its own `question` and `explanation`) Geral's. "Descartar" closes without
// saving, "Continuar editando" goes back to the rules as they were left. It follows the
// Apagar confirmation's look (DeleteTaskDialog); Esc here means "Continuar editando".
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useModal } from '../components/useModal.js';

export function DiscardRulesDialog({
  question,
  explanation,
  onKeepEditing,
  onDiscard,
}: {
  /** The wording when what is unsaved is not the rules; the rules' wording when left out. */
  question?: string;
  explanation?: string;
  onKeepEditing: () => void;
  onDiscard: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onKeepEditing);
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
          {question ?? t('automations.discardChanges.question')}
        </h2>
        <p className="modal__text" id={textId}>
          {explanation ?? t('automations.discardChanges.explanation')}
        </p>
      </div>
      <div className="modal__footer">
        <button type="button" className="button button--ghost" autoFocus onClick={onKeepEditing}>
          {t('automations.discardChanges.keepEditing')}
        </button>
        <button type="button" className="button button--danger" onClick={onDiscard}>
          {t('automations.discardChanges.discard')}
        </button>
      </div>
    </dialog>
  );
}
