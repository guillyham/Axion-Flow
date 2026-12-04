// Quadros › ⋯ › Apagar asks first: "Apagar o quadro <nome>?" Only a board without tasks gets
// here (the menu shows the entry disabled otherwise), but the server still decides: a task that
// arrived in the meantime makes it answer 409, shown here as the reason.
import type { BoardListItemResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { useModal } from '../components/useModal.js';
import { keys } from '../queries.js';

export function DeleteBoardDialog({
  board,
  onClose,
}: {
  board: BoardListItemResponse;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();

  const remove = useMutation({
    mutationFn: () => api.deleteBoard(board.id),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: keys.board(board.id), exact: true });
      await queryClient.invalidateQueries({ queryKey: keys.boards });
      void queryClient.invalidateQueries({ queryKey: keys.boardFavourites });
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
          {t('boardList.deleteDialog.question', { name: board.name })}
        </h2>
        <p className="modal__text" id={textId}>
          {t('boardList.deleteDialog.explanation')}
        </p>
        {remove.isError && (
          <p className="error-text" role="alert">
            {t('boardList.deleteDialog.failed', { message: remove.error.message })}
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
          {t('boardList.deleteDialog.confirm')}
        </button>
      </div>
    </dialog>
  );
}
