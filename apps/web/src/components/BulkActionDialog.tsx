// The dialog of one bulk action (spec §27), from the selection bar or the column menu: it says
// how many tasks it applies to, asks what the action needs (BulkActionFields), and sends one
// `POST /tasks/bulk`. The answer (changed, refused, follow-ups to offer) goes to `onDone`.
import type { BulkTaskResponse } from '@rr/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import {
  bulkActionBody,
  emptyBulkInput,
  type BulkActionId,
  type BulkInput,
} from '../board/bulkActions.js';
import { entryStageId } from '../board/entryStage.js';
import { boardQuery } from '../queries.js';
import { BulkActionFields } from './BulkActionFields.js';
import { useModal } from './useModal.js';

/**
 * The actions that ask for nothing: a confirmation (alertdialog) rather than a form, whose button
 * says the action (`bulk.<id>.confirm`); the others' button says "Aplicar".
 */
const CONFIRM_ONLY: ReadonlySet<BulkActionId> = new Set(['deliver', 'clearAssignees', 'delete']);

/** Whether the action has what it needs to be sent. */
function isReady(action: BulkActionId, input: BulkInput, backlogId: string | null): boolean {
  if (action === 'move')
    return input.boardId !== '' && (input.stageId !== '' || backlogId !== null);
  if (action === 'addAssignees' || action === 'removeAssignees') return input.userIds.length > 0;
  return true;
}

export function BulkActionDialog({
  action,
  numbers,
  boardId,
  onClose,
  onDone,
}: {
  action: BulkActionId;
  numbers: readonly number[];
  boardId: string;
  onClose: () => void;
  onDone: (result: BulkTaskResponse) => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  const textId = useId();
  const [input, setInput] = useState<BulkInput>({ ...emptyBulkInput, boardId });
  const change = (changes: Partial<BulkInput>) => setInput((old) => ({ ...old, ...changes }));

  // "Alterar etapa e quadro" with no stage picked means the picked board's Backlog (entryStage.ts).
  const target = useQuery({ ...boardQuery(input.boardId), enabled: action === 'move' });
  const backlogId = entryStageId(target.data?.stages ?? []);
  const toSend: BulkInput =
    action === 'move' && input.stageId === '' ? { ...input, stageId: backlogId ?? '' } : input;

  const run = useMutation({
    mutationFn: () =>
      api.bulkTasks({ numbers: [...numbers], action: bulkActionBody(action, toSend) }),
    onSuccess: onDone,
  });

  const isConfirm = CONFIRM_ONLY.has(action);
  const confirmLabel = isConfirm ? t(`bulk.${action}.confirm`) : t('bulk.apply');

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small"
      role={isConfirm ? 'alertdialog' : 'dialog'}
      aria-labelledby={headingId}
      aria-describedby={textId}
      onCancel={modal.onCancel}
    >
      <div className="modal__body">
        <h2 className="modal__title" id={headingId}>
          {t(`bulk.${action}.label`)}
        </h2>
        <p className="modal__text" id={textId}>
          {t('bulk.count', { count: numbers.length })}
          {action === 'delete' && ` ${t('bulk.delete.explanation')}`}
        </p>
        <BulkActionFields action={action} boardId={boardId} input={input} onChange={change} />
        {run.isError && (
          <p className="error-text" role="alert">
            {t('bulk.failed', { message: run.error.message })}
          </p>
        )}
      </div>
      <div className="modal__footer">
        <button
          type="button"
          className="button button--ghost"
          autoFocus={isConfirm}
          onClick={onClose}
        >
          {t('dialog.cancel')}
        </button>
        <button
          type="button"
          className={action === 'delete' ? 'button button--danger' : 'button'}
          disabled={run.isPending || !isReady(action, input, backlogId)}
          onClick={() => run.mutate()}
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
