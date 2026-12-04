// "Fechar projeto" asks first and says what closing means: the project gets today as its
// "Data de entrega", leaves the project pickers, and keeps its tasks; open ones stay open, and
// the dialog says how many there still are so nobody closes a project by mistake mid-work.
import type { ProjectDetailResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { useModal } from '../components/useModal.js';
import { keys } from '../queries.js';

/**
 * The project's tasks not yet delivered. The page counts only the tasks the person sees; the
 * people who may close a project see them all (visibility.ts), so for them it is every task.
 */
export function openTaskCount(project: ProjectDetailResponse): number {
  return Math.max(0, project.taskCount - project.deliveredTaskCount);
}

export function CloseProjectDialog({
  project,
  onClose,
}: {
  project: ProjectDetailResponse;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();
  const openTasks = openTaskCount(project);

  const close = useMutation({
    mutationFn: () => api.updateProject(project.id, { isClosed: true }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.projectPages });
      await queryClient.invalidateQueries({ queryKey: keys.projects });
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
          {t('projects.settings.closeQuestion', { name: project.name })}
        </h2>
        <div className="close-project-dialog__text" id={textId}>
          <p className="modal__text">{t('projects.settings.closeMeaning')}</p>
          <p className="modal__text">{t('projects.settings.openTasks', { count: openTasks })}</p>
        </div>
        {close.isError && (
          <p className="error-text" role="alert">
            {t('projects.settings.saveFailed', { message: close.error.message })}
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
          disabled={close.isPending}
          onClick={() => close.mutate()}
        >
          {t('projects.settings.closeConfirm')}
        </button>
      </div>
    </dialog>
  );
}
