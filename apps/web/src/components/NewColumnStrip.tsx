// "+ Nova coluna" at the end of the board (l-dark.html): a dashed strip with the words written
// downwards. Clicking it turns it into a small form for the column's name and its type (what it
// does to time, or that it delivers: columnKinds.ts, counting by default); Criar adds the stage
// through `POST /boards/:id/stages` (board admins; anyone else gets the server's refusal).
// An open column goes before the first done column, so delivered work stays at the board's end;
// a done one, or any on a board without done columns, goes to the end.
import type { StageResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { NEW_COLUMN_KIND, newStageBody, type ColumnKind } from '../board/columnKinds.js';
import { stageRefusalText } from '../board/stageRefusals.js';
import { keys } from '../queries.js';
import { ColumnKindField } from './ColumnKindField.js';

export function NewColumnStrip({
  boardId,
  stages,
}: {
  boardId: string;
  stages: readonly StageResponse[];
}) {
  const { t } = useTranslation();
  const [isEditing, setIsEditing] = useState(false);

  if (!isEditing) {
    return (
      <button type="button" className="new-column" onClick={() => setIsEditing(true)}>
        <span aria-hidden="true">+</span>
        <span className="new-column__label">{t('newColumn.open')}</span>
      </button>
    );
  }
  return <NewColumnForm boardId={boardId} stages={stages} onDone={() => setIsEditing(false)} />;
}

function NewColumnForm({
  boardId,
  stages,
  onDone,
}: {
  boardId: string;
  stages: readonly StageResponse[];
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ColumnKind>(NEW_COLUMN_KIND);
  const create = useMutation({
    mutationFn: () => api.createStage(boardId, newStageBody(stages, name, kind)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.board(boardId) });
      onDone();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() !== '') create.mutate();
  };
  const cancelOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') onDone();
  };

  return (
    <form className="new-column-form" onSubmit={submit} onKeyDown={cancelOnEscape}>
      <label className="new-column-form__label">
        {t('newColumn.name')}
        <input
          className="new-column-form__input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoFocus
          maxLength={255}
        />
      </label>
      <ColumnKindField
        label={t('newColumn.kind')}
        kind={kind}
        onChange={setKind}
        className="new-column-form__label"
        selectClassName="new-column-form__input"
      />
      {create.isError && (
        <p className="error-text" role="alert">
          {stageRefusalText(t, create.error)}
        </p>
      )}
      <div className="new-column-form__actions">
        <button type="button" className="button button--ghost" onClick={onDone}>
          {t('newColumn.cancel')}
        </button>
        <button type="submit" className="button" disabled={name.trim() === '' || create.isPending}>
          {t('newColumn.create')}
        </button>
      </div>
    </form>
  );
}
