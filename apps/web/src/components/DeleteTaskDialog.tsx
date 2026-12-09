// "Apagar" asks first (plan W2): "Apagar a tarefa #N? Ela some do quadro; o histórico fica
// guardado." The delete is soft (plan Decision 3): the task leaves every list, its events stay.
import type { TaskCardResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';
import { useModal } from './useModal.js';

export function DeleteTaskDialog({
  task,
  onClose,
  onDeleted,
}: {
  task: TaskCardResponse;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();

  const remove = useMutation({
    mutationFn: () => api.deleteTask(task.number),
    onSuccess: () => {
      // Leave first, then forget the task: a screen still showing it would refetch a 404.
      onDeleted();
      queryClient.removeQueries({ queryKey: keys.task(task.number) });
      ownWrites.rememberBoardsReloaded([task.number], [task.boardId]);
      void queryClient.invalidateQueries({ queryKey: keys.boardTasks(task.boardId) });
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
          {t('deleteTask.question', { number: task.number })}
        </h2>
        <p className="modal__text" id={textId}>
          {t('deleteTask.explanation')}
        </p>
        {remove.isError && (
          <p className="error-text" role="alert">
            {t('deleteTask.failed', { message: remove.error.message })}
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
          {t('deleteTask.confirm')}
        </button>
      </div>
    </dialog>
  );
}
