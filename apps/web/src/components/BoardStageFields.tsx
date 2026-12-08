// Quadro and Etapa: where a cloned task goes (the card menu's Clonar) or where tasks are moved
// (the selection bar's "Alterar etapa e quadro"). Picking another board puts the task in that
// board's Backlog until a stage is picked (its first open column if it has none, entryStage.ts).
// Quadro is the searchable picker of the new-task form, with the same boards: only those that take
// new tasks (a locked one refuses the clone or the move), newest sprint first (newTaskBoards.ts).
// Etapa is a searchable select (SelectField.tsx) of the chosen board's columns.
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { entryStageId } from '../board/entryStage.js';
import { boardQuery, boardsQuery } from '../queries.js';
import { boardsForNewTask } from './newTaskBoards.js';
import { SearchPicker } from './SearchPicker.js';
import { SelectField } from './SelectField.js';

/** `stageId` null: the board's Backlog, or its first open column without one (entryStage.ts). */
export type Place = { boardId: string; stageId: string | null };

export function BoardStageFields({
  place,
  onChange,
}: {
  place: Place;
  onChange: (place: Place) => void;
}) {
  const { t } = useTranslation();
  const boardFieldId = useId();
  const boardLabelId = useId();
  const stageLabelId = useId();
  const boards = useQuery(boardsQuery);
  const board = useQuery(boardQuery(place.boardId));
  const stages = board.data?.stages ?? [];
  const backlogId = entryStageId(stages) ?? '';
  const stageChoices = stages.map((stage) => ({ value: stage.id, label: stage.name }));

  return (
    <>
      <div className="form-field">
        <span id={boardLabelId}>{t('newTask.board')}</span>
        <SearchPicker
          id={boardFieldId}
          labelId={boardLabelId}
          label={t('newTask.board')}
          sections={[{ heading: null, options: boardsForNewTask(boards.data ?? []) }]}
          chosenId={place.boardId}
          placeholder={t('newTask.boardPlaceholder')}
          searchPlaceholder={t('picker.search')}
          onPick={(boardId) => onChange({ boardId, stageId: null })}
        />
      </div>
      <div className="form-field">
        <span id={stageLabelId}>{t('newTask.stage')}</span>
        <SelectField
          labelId={stageLabelId}
          label={t('newTask.stage')}
          value={place.stageId ?? backlogId}
          choices={stageChoices}
          disabled={stages.length === 0}
          onChange={(stageId) => {
            onChange({ boardId: place.boardId, stageId: stageId === backlogId ? null : stageId });
          }}
        />
      </div>
    </>
  );
}
