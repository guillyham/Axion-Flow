// The new-task form's header (docs/design/new-task/new-task.html): "Nova tarefa em [quadro] /
// [etapa]", the place the task goes as two pickers, then ×. The board picker offers the boards
// that take new tasks (newTaskBoards.ts); the column picker, the chosen board's columns, its
// Backlog first. "Criar a partir da #N" says so before the place. After the place, on the same
// line, what the task is: Tipo "no projeto" Projeto (`kind`, NewTaskKind; owner's sketch 2026-12-04).
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { boardQuery, boardsQuery } from '../queries.js';
import { BoardIcon, Close } from './icons.js';
import { boardsForNewTask, isClosedBoard } from './newTaskBoards.js';
import { SearchPicker } from './SearchPicker.js';

const PLACE_CLASS = 'new-task-place';

export function NewTaskHeader({
  boardId,
  stageId,
  createdFromNumber,
  onBoardChange,
  onStageChange,
  onClose,
  kind,
}: {
  boardId: string | null;
  /** null: the board's Backlog, its first column. */
  stageId: string | null;
  /** The task this one is made from ("Criar a partir desta"), until the first one is saved. */
  createdFromNumber: number | undefined;
  onBoardChange: (boardId: string | null) => void;
  onStageChange: (stageId: string) => void;
  onClose: () => void;
  /** Tipo "no projeto" Projeto, shown after the place. */
  kind: ReactNode;
}) {
  const { t } = useTranslation();
  const boardLabelId = useId();
  const stageLabelId = useId();
  const where =
    createdFromNumber === undefined
      ? t('newTask.where')
      : t('newTask.whereFrom', { number: createdFromNumber });
  return (
    <div className="new-task__head">
      {/* The pickers' names, kept out of the sentence the header reads as. */}
      <span id={boardLabelId} className="visually-hidden">
        {t('newTask.board')}
      </span>
      <span id={stageLabelId} className="visually-hidden">
        {t('newTask.stage')}
      </span>
      <div className="new-task__where">
        {where}
        <BoardPlace labelId={boardLabelId} boardId={boardId} onBoardChange={onBoardChange} />
        <span className="new-task__separator" aria-hidden="true">
          /
        </span>
        <StagePlace
          labelId={stageLabelId}
          boardId={boardId}
          stageId={stageId}
          onStageChange={onStageChange}
        />
      </div>
      {kind}
      <button
        type="button"
        className="icon-button new-task__close"
        aria-label={t('dialog.close')}
        title={t('dialog.close')}
        onClick={onClose}
      >
        <Close />
      </button>
    </div>
  );
}

function BoardPlace({
  labelId,
  boardId,
  onBoardChange,
}: {
  labelId: string;
  boardId: string | null;
  onBoardChange: (boardId: string | null) => void;
}) {
  const { t } = useTranslation();
  const boards = useQuery(boardsQuery);
  // A preset board that turns out locked (opened from a locked board's screen) is dropped, so the
  // person picks one that takes the task instead of meeting the refusal on Criar tarefa.
  const mustDropBoard = isClosedBoard(boards.data ?? [], boardId);
  useEffect(() => {
    if (mustDropBoard) onBoardChange(null);
  }, [mustDropBoard, onBoardChange]);
  return (
    <SearchPicker
      labelId={labelId}
      label={t('newTask.board')}
      sections={[{ heading: null, options: boardsForNewTask(boards.data ?? []) }]}
      chosenId={boardId}
      placeholder={t('newTask.chooseBoard')}
      searchPlaceholder={t('picker.search')}
      onPick={onBoardChange}
      fieldClassName={PLACE_CLASS}
      fieldIcon={<BoardIcon />}
    />
  );
}

function StagePlace({
  labelId,
  boardId,
  stageId,
  onStageChange,
}: {
  labelId: string;
  boardId: string | null;
  stageId: string | null;
  onStageChange: (stageId: string) => void;
}) {
  const { t } = useTranslation();
  const board = useQuery({ ...boardQuery(boardId ?? ''), enabled: boardId !== null });
  const stages = board.data?.stages ?? [];
  return (
    <SearchPicker
      labelId={labelId}
      label={t('newTask.stage')}
      sections={[{ heading: null, options: stages }]}
      chosenId={stageId ?? stages[0]?.id ?? null}
      placeholder={t('newTask.stage')}
      searchPlaceholder={t('picker.search')}
      onPick={onStageChange}
      fieldClassName={PLACE_CLASS}
    />
  );
}
