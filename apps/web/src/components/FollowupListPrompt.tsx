// The delivery prompt for a bulk delivery (spec §27 and §22): one question listing every next
// follow-up the delivered tasks have. Nothing is created by itself: **Criar** creates them all,
// **Agora não** leaves them pending (each task's chain panel keeps its Criar button).
import type { NextFollowupResponse } from '@rr/shared';
import { useMutation } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { useModal } from './useModal.js';

/**
 * Creates each follow-up in turn and answers the titles that could not be created. One made
 * meanwhile by someone else (409 `already_created`) is not a failure: it exists, as asked.
 */
async function createAll(followups: readonly NextFollowupResponse[]): Promise<string[]> {
  const failed: string[] = [];
  for (const followup of followups) {
    try {
      await api.createFollowup(followup.id);
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'already_created')) {
        failed.push(followup.title);
      }
    }
  }
  return failed;
}

export function FollowupListPrompt({
  followups,
  onClose,
}: {
  followups: readonly NextFollowupResponse[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();

  const create = useMutation({
    mutationFn: () => createAll(followups),
    // Nothing to reload here: each follow-up's live event reloads every chain panel and the board
    // it went to (live/eventKeys.ts).
    onSuccess: (failed) => {
      if (failed.length === 0) onClose();
    },
  });
  const failed = create.data ?? [];

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small"
      role="alertdialog"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <div className="modal__body">
        <h2 className="modal__title" id={headingId}>
          {t('followupPrompt.questionMany')}
        </h2>
        <ul className="followup-list">
          {followups.map((followup) => (
            <li key={followup.id}>{followup.title}</li>
          ))}
        </ul>
        <p className="modal__text">{t('followupPrompt.hintMany')}</p>
        {failed.length > 0 && (
          <p className="error-text" role="alert">
            {t('followupPrompt.failedMany', { titles: failed.join('; ') })}
          </p>
        )}
      </div>
      <div className="modal__footer">
        {failed.length > 0 ? (
          <button type="button" className="button" autoFocus onClick={onClose}>
            {t('dialog.close')}
          </button>
        ) : (
          <>
            <button type="button" className="button button--ghost" onClick={onClose}>
              {t('followupPrompt.notNow')}
            </button>
            <button
              type="button"
              className="button"
              autoFocus
              disabled={create.isPending}
              onClick={() => create.mutate()}
            >
              {t('followupPrompt.createMany')}
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
