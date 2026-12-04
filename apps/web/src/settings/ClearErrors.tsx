// Configurações › Erros › Limpar (owner request 2026-12-03): empties the list of open errors in
// one go by marking every open error resolved, after asking. Nothing is deleted: cleared errors
// stay under Situação › Resolvidos, and one that happens again reopens by itself (the registry's
// own rule). Each change goes through the same PATCH as the row's status, so each is a command
// with its `error_group.updated` event.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { useModal } from '../components/useModal.js';
import { errorGroupsQuery, keys } from '../queries.js';

export function ClearErrorsButton() {
  const { t } = useTranslation();
  const openErrors = useQuery(errorGroupsQuery('recent', 'open'));
  const [isAsking, setAsking] = useState(false);
  const openCount = openErrors.data?.length ?? 0;

  return (
    <>
      <button
        type="button"
        className="button button--outline"
        title={t('settings.errors.clear.hint')}
        disabled={openCount === 0}
        onClick={() => setAsking(true)}
      >
        {t('settings.errors.clear.open')}
      </button>
      {isAsking && <ClearErrorsDialog count={openCount} onClose={() => setAsking(false)} />}
    </>
  );
}

function ClearErrorsDialog({ count, onClose }: { count: number; onClose: () => void }) {
  const { t } = useTranslation();
  const headingId = useId();
  const textId = useId();
  const modal = useModal(onClose);
  const queryClient = useQueryClient();
  const clear = useMutation({
    // Asked afresh, so an error that arrived after the list loaded is cleared too.
    mutationFn: async () => {
      const open = await api.errorGroups('recent', 'open');
      for (const group of open) await api.updateErrorGroup(group.id, 'resolved');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.errorGroups }),
    onSuccess: onClose,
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
          {t('settings.errors.clear.question', { count })}
        </h2>
        <p className="modal__text" id={textId}>
          {t('settings.errors.clear.explanation')}
        </p>
        {clear.isError && (
          <p className="error-text" role="alert">
            {t('settings.errors.clear.failed', { message: clear.error.message })}
          </p>
        )}
      </div>
      <div className="modal__footer">
        <button type="button" className="button button--ghost" autoFocus onClick={onClose}>
          {t('dialog.cancel')}
        </button>
        <button
          type="button"
          className="button"
          disabled={clear.isPending}
          onClick={() => clear.mutate()}
        >
          {t('settings.errors.clear.confirm')}
        </button>
      </div>
    </dialog>
  );
}
