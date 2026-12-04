// "Reportar problema" (account menu): the person says in a sentence what they were doing when
// something went wrong. The server puts it on their latest error of the last minutes, or keeps it
// as a report of its own (POST /api/v1/error-reports/problem). Admins read it in Configurações ›
// Erros.
import { ERROR_NOTE_MAX } from '@rr/shared';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { useModal } from '../components/useModal.js';
import { APP_BUILD } from './reporter.js';

export function ReportProblemDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  const [note, setNote] = useState('');
  const send = useMutation({
    mutationFn: () =>
      api.reportProblem({
        note: note.trim(),
        path: window.location.pathname,
        userAgent: navigator.userAgent,
        appBuild: APP_BUILD,
      }),
  });

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <div className="modal__body">
        <h2 className="modal__title" id={headingId}>
          {t('reportProblem.title')}
        </h2>
        {send.isSuccess ? (
          <p className="modal__text" role="status">
            {t('reportProblem.thanks')}
          </p>
        ) : (
          <label className="field">
            {t('reportProblem.question')}
            <textarea
              className="input report-problem__text"
              value={note}
              maxLength={ERROR_NOTE_MAX}
              rows={4}
              autoFocus
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        )}
        {send.isError && (
          <p className="error-text" role="alert">
            {t('reportProblem.failed', { message: send.error.message })}
          </p>
        )}
      </div>
      <div className="modal__footer">
        {send.isSuccess ? (
          <button type="button" className="button" autoFocus onClick={onClose}>
            {t('dialog.close')}
          </button>
        ) : (
          <>
            <button type="button" className="button button--ghost" onClick={onClose}>
              {t('dialog.cancel')}
            </button>
            <button
              type="button"
              className="button"
              disabled={note.trim() === '' || send.isPending}
              onClick={() => send.mutate()}
            >
              {t('reportProblem.send')}
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
