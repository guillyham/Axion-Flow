// "Clonar" (spec §26): a new task made from this one, with a new number. The dialog asks for the
// title (default "(cópia) <title>"), Quadro and Etapa, and what to copy: Todos, Alocados, Anexos,
// Descrição, Tarefas seguintes. Type and project always come along; comments and the task log
// never do (`POST /tasks/:number/clone`).
import type { CloneTaskBody, TaskCardResponse, TaskWriteResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { entryStageId } from '../board/entryStage.js';
import { boardQuery, keys } from '../queries.js';
import { BoardStageFields, type Place } from './BoardStageFields.js';
import { useModal } from './useModal.js';

type CopyChoices = {
  assignees: boolean;
  attachments: boolean;
  description: boolean;
  followups: boolean;
};
type CopyPart = keyof CopyChoices;

const copyParts: readonly CopyPart[] = ['assignees', 'attachments', 'description', 'followups'];
const everything: CopyChoices = {
  assignees: true,
  attachments: true,
  description: true,
  followups: true,
};
const nothing: CopyChoices = {
  assignees: false,
  attachments: false,
  description: false,
  followups: false,
};

export function CloneDialog({
  task,
  onClose,
  onCloned,
}: {
  task: TaskCardResponse;
  onClose: () => void;
  onCloned: (clone: TaskWriteResponse) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const modal = useModal(onClose);
  const headingId = useId();
  const [title, setTitle] = useState(t('clone.defaultTitle', { title: task.title }));
  const [place, setPlace] = useState<Place>({ boardId: task.boardId, stageId: task.stageId });
  const [copy, setCopy] = useState<CopyChoices>(everything);
  // The clone API needs a stage; "the Backlog" (null) is the chosen board's (entryStage.ts).
  const board = useQuery(boardQuery(place.boardId));
  const stageId = place.stageId ?? entryStageId(board.data?.stages ?? []);

  const clone = useMutation({
    mutationFn: (body: CloneTaskBody) => api.cloneTask(task.number, body),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: keys.boardTasks(created.boardId) });
      onCloned(created);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (title.trim() === '' || stageId === null || clone.isPending) return;
    clone.mutate({ title: title.trim(), boardId: place.boardId, stageId, copy });
  };

  return (
    <dialog ref={modal.ref} className="modal" aria-labelledby={headingId} onCancel={modal.onCancel}>
      <form className="modal__form" onSubmit={submit}>
        <div className="modal__header">
          <h2 className="modal__title" id={headingId}>
            {t('clone.heading', { number: task.number })}
          </h2>
        </div>
        <div className="modal__body">
          <label className="form-field">
            {t('clone.title')}
            <input
              className="input"
              required
              maxLength={500}
              autoFocus
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <BoardStageFields place={place} onChange={setPlace} />
          <CopyChecklist copy={copy} onChange={setCopy} />
          {clone.isError && (
            <p className="error-text" role="alert">
              {t('clone.failed', { message: clone.error.message })}
            </p>
          )}
        </div>
        <div className="modal__footer">
          <button type="button" className="button button--ghost" onClick={onClose}>
            {t('dialog.cancel')}
          </button>
          <button
            type="submit"
            className="button"
            disabled={clone.isPending || title.trim() === ''}
          >
            {t('clone.submit')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Copiar: "Todos" ticks or unticks every part, and shows a dash when only some are ticked. */
function CopyChecklist({
  copy,
  onChange,
}: {
  copy: CopyChoices;
  onChange: (copy: CopyChoices) => void;
}) {
  const { t } = useTranslation();
  const allBox = useRef<HTMLInputElement>(null);
  const tickedCount = copyParts.filter((part) => copy[part]).length;
  const isAll = tickedCount === copyParts.length;

  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = tickedCount > 0 && !isAll;
  }, [tickedCount, isAll]);

  return (
    <fieldset className="copy-checklist">
      <legend className="form-label">{t('clone.copy')}</legend>
      <label className="check">
        <input
          ref={allBox}
          type="checkbox"
          checked={isAll}
          onChange={(event) => onChange(event.target.checked ? everything : nothing)}
        />
        {t('clone.all')}
      </label>
      {copyParts.map((part) => (
        <label key={part} className="check check--indented">
          <input
            type="checkbox"
            checked={copy[part]}
            onChange={(event) => onChange({ ...copy, [part]: event.target.checked })}
          />
          {t(`clone.part.${part}`)}
        </label>
      ))}
    </fieldset>
  );
}
