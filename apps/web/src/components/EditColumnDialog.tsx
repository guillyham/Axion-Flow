// "Editar coluna" from the column's ⋯ (spec §19, changed 2026-11-29): a modal over the board, per
// the user's rule that settings open as modals, to rename the column and change its type (what it
// does to time, or that it delivers, or is the aborted delivery). Salvar sends only what changed
// to `PATCH /stages/:id`. The board's last done column stays done: its open types are disabled,
// and the server refuses them anyway (shown in pt-BR, stageRefusals.ts). The Backlog only takes a
// new name (owner, 2026-12-03): it stays first and does not count time, so its type is shown
// but cannot change, and its name never suggests another one.
import type { StageResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import {
  columnKindOf,
  columnKindNamed,
  COLUMN_KINDS,
  editedStageChanges,
  isLastDoneStage,
  isDeliveringKind,
  type ColumnKind,
} from '../board/columnKinds.js';
import { stageRefusalText } from '../board/stageRefusals.js';
import { keys } from '../queries.js';
import { ColumnKindField } from './ColumnKindField.js';
import { useModal } from './useModal.js';

export function EditColumnDialog({
  stage,
  stages,
  onClose,
}: {
  stage: StageResponse;
  stages: readonly StageResponse[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const [name, setName] = useState(stage.name);
  const mustStayDone = isLastDoneStage(stages, stage);
  const isBacklog = stage.isFixed;
  const labels = Object.fromEntries(
    COLUMN_KINDS.map((kind) => [kind, t(`columnKind.${kind}`)]),
  ) as Record<ColumnKind, string>;
  const namedKind = (name: string) => {
    const inferred = columnKindNamed(name, labels);
    if (isBacklog || inferred === null) return null;
    if (mustStayDone && !isDeliveringKind(inferred)) return null;
    return inferred;
  };
  // The saved type, never one guessed from the name: a column called "Abortada" that counts time
  // must not change type by being opened and saved. The name suggests a type only as it is typed.
  const [kind, setKind] = useState<ColumnKind>(() => columnKindOf(stage));
  const [hasChosenKind, setChosenKind] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const changes = editedStageChanges(stage, { name, kind });
      if (changes) await api.updateStage(stage.id, changes);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.board(stage.boardId), exact: true });
      onClose();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() === '' || save.isPending) return;
    save.mutate();
  };

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      <form className="modal__form" onSubmit={submit}>
        <div className="modal__header">
          <h2 className="modal__title" id={headingId}>
            {t('editColumn.heading', { stage: stage.name })}
          </h2>
        </div>
        <div className="modal__body">
          <label className="form-field">
            {t('editColumn.name')}
            <input
              className="input"
              required
              maxLength={255}
              autoFocus
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                const inferred = namedKind(event.target.value);
                if (!hasChosenKind && inferred !== null) setKind(inferred);
              }}
            />
          </label>
          <ColumnKindField
            label={t('columnKind.label')}
            kind={kind}
            onChange={(next) => {
              setChosenKind(true);
              setKind(next);
            }}
            onlyDelivering={mustStayDone}
            disabled={isBacklog}
          />
          {mustStayDone && <p className="modal__text">{t('editColumn.lastDone')}</p>}
          {isBacklog && <p className="modal__text">{t('editColumn.backlogKind')}</p>}
          {save.isError && (
            <p className="error-text" role="alert">
              {stageRefusalText(t, save.error)}
            </p>
          )}
        </div>
        <div className="modal__footer">
          <button type="button" className="button button--ghost" onClick={onClose}>
            {t('dialog.cancel')}
          </button>
          <button type="submit" className="button" disabled={save.isPending || name.trim() === ''}>
            {t('editColumn.save')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
