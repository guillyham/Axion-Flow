// Apagar in the "Criar em outro quadro" builder asks first, as every delete in the app does:
// "Apagar a regra <nome>?". The tasks the rule already created stay; only the rule goes.
import type { BoardAutomationResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { useModal } from '../../components/useModal.js';
import { keys } from '../../queries.js';

export function DeleteCrossBoardDialog({
  boardId,
  rule,
  onClose,
  onDeleted,
}: {
  boardId: string;
  rule: { id: string; name: string };
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();

  const remove = useMutation({
    mutationFn: () => api.deleteBoardAutomation(rule.id),
    onSuccess: () => {
      // Off the list at once, so the builder moves to the next rule without waiting for a reload.
      queryClient.setQueryData<BoardAutomationResponse[]>(keys.boardAutomations(boardId), (rules) =>
        rules?.filter((each) => each.id !== rule.id),
      );
      void queryClient.invalidateQueries({ queryKey: keys.boardAutomations(boardId) });
      onDeleted();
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
          {t('crossBoardAutomations.deleteDialog.question', { name: rule.name })}
        </h2>
        <p className="modal__text" id={textId}>
          {t('crossBoardAutomations.deleteDialog.explanation')}
        </p>
        {remove.isError && (
          <p className="error-text" role="alert">
            {t('crossBoardAutomations.deleteDialog.failed', { message: remove.error.message })}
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
          {t('crossBoardAutomations.deleteDialog.confirm')}
        </button>
      </div>
    </dialog>
  );
}
