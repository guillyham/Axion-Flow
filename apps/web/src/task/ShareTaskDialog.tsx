// Compartilhar tarefa, from the task's ⋯ menu on a card or in the task screen (owner decision
// 2026-12-09): a modal dialog holding the share panel (SharePanel.tsx). Once sent it says who got
// the task ("Compartilhada com Ana e Bia") until Fechar.
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useModal } from '../components/useModal.js';
import { SharePanel } from './SharePanel.js';

export function ShareTaskDialog({
  taskNumber,
  canOpenBoard,
  onClose,
}: {
  taskNumber: number;
  /** False for someone who sees the task only as its follower: they cannot add followers. */
  canOpenBoard: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  const [sharedWith, setSharedWith] = useState<string | null>(null);

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <div className="modal__header">
        <h2 className="modal__title" id={headingId}>
          {t('taskShare.title', { number: taskNumber })}
        </h2>
      </div>
      {sharedWith === null ? (
        <SharePanel
          taskNumber={taskNumber}
          canOpenBoard={canOpenBoard}
          onShared={setSharedWith}
          onCancel={onClose}
        />
      ) : (
        <>
          <div className="modal__body">
            <p className="modal__text" role="status">
              {t('taskShare.done', { names: sharedWith })}
            </p>
          </div>
          <div className="modal__footer">
            <button type="button" className="button" autoFocus onClick={onClose}>
              {t('dialog.close')}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
