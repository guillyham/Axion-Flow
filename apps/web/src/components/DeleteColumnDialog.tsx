// "Apagar coluna" asks first: "Apagar a coluna <nome>?" Only an empty column gets here (the menu
// shows the entry disabled otherwise), but the server still decides: a task that arrived in the
// meantime makes it answer 409, shown here as the reason, and a refusal people can understand
// (the board's last open or done column) is said in pt-BR (stageRefusals.ts). The Backlog is
// removed the same way since 2026-12-03.
import type { StageResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { knownStageRefusal } from '../board/stageRefusals.js';
import { keys } from '../queries.js';
import { useModal } from './useModal.js';

export function DeleteColumnDialog({
  stage,
  onClose,
}: {
  stage: StageResponse;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();

  const remove = useMutation({
    mutationFn: () => api.deleteStage(stage.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.board(stage.boardId), exact: true });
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
          {t('deleteColumn.question', { stage: stage.name })}
        </h2>
        <p className="modal__text" id={textId}>
          {t('deleteColumn.explanation')}
        </p>
        {remove.isError && (
          <p className="error-text" role="alert">
            {knownStageRefusal(t, remove.error) ??
              t('deleteColumn.failed', { message: remove.error.message })}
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
          {t('deleteColumn.confirm')}
        </button>
      </div>
    </dialog>
  );
}
