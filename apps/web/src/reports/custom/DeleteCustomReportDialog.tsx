// A custom report card's Excluir asks first, as every delete in the app does (DeleteBoardDialog):
// "Excluir o relatório "<nome>"?". The delete is a command with its event on the server; the run
// log keeps the report's runs.
import type { CustomReportSummary } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { useModal } from '../../components/useModal.js';
import { reloadSavedCustomReport } from './queries.js';

export function DeleteCustomReportDialog({
  report,
  onClose,
}: {
  report: CustomReportSummary;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();

  const remove = useMutation({
    mutationFn: () => api.deleteCustomReport(report.id),
    onSuccess: async () => {
      await reloadSavedCustomReport(queryClient, report.id);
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
          {t('reports.custom.deleteDialog.question', { name: report.name })}
        </h2>
        <p className="modal__text" id={textId}>
          {t('reports.custom.deleteDialog.explanation')}
        </p>
        {remove.isError && (
          <p className="error-text" role="alert">
            {t('reports.custom.deleteDialog.failed', { message: remove.error.message })}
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
          {t('reports.custom.deleteDialog.confirm')}
        </button>
      </div>
    </dialog>
  );
}
