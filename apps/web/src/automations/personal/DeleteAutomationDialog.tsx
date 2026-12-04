// The builder's Apagar asks first, as every delete in the app does (DeleteBoardDialog): "Apagar a
// automação <nome>?". What the rule already changed in tasks stays; only the rule goes.
import type { PersonalAutomationListResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { useModal } from '../../components/useModal.js';
import { keys } from '../../queries.js';

export function DeleteAutomationDialog({
  automation,
  onClose,
  onDeleted,
}: {
  automation: { id: string; name: string };
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();

  const remove = useMutation({
    mutationFn: () => api.deletePersonalAutomation(automation.id),
    onSuccess: () => {
      // Off the list at once, so the builder moves to the next rule without waiting for a reload.
      queryClient.setQueryData<PersonalAutomationListResponse['items']>(
        keys.personalAutomations,
        (rules) => rules?.filter((rule) => rule.id !== automation.id),
      );
      void queryClient.invalidateQueries({ queryKey: keys.personalAutomations });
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
          {t('personalAutomations.deleteDialog.question', { name: automation.name })}
        </h2>
        <p className="modal__text" id={textId}>
          {t('personalAutomations.deleteDialog.explanation')}
        </p>
        {remove.isError && (
          <p className="error-text" role="alert">
            {t('personalAutomations.deleteDialog.failed', { message: remove.error.message })}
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
          {t('personalAutomations.deleteDialog.confirm')}
        </button>
      </div>
    </dialog>
  );
}
