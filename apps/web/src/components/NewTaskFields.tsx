// The four fields on the new-task form's header line (NewTaskHeader.tsx): where the task goes
// (Quadro / Etapa), then what it is (Tipo, Projeto). One family of controls: the same height, shape
// and type, Tipo and Projeto told apart by their colour alone, and no words between them (owner,
// 2026-12-11: the sentence they used to read as broke into stacked pills and hanging words). A name
// too long for its field ends in "…" and is read whole on hover. How they are arranged at each
// width is in new-task.css (.new-task__fields).
// Tipo is required: picking it picks the flow, so the dialog decides what else changes (`withType`).
// Projeto is required too (owner decision 2026-12-04, docs/features.md "Projeto obrigatório"): it
// offers no "Sem projeto" and no × to clear it, and when creating was refused for want of one, the
// reason is written under the field.
import type { TaskTypeResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { boardQuery, boardsQuery, clientsQuery, projectsQuery } from '../queries.js';
import { isClosedProject, isHiddenType, pickable } from '../settings/listFilter.js';
import { BoardIcon, Folder } from './icons.js';
import { boardsForNewTask, isClosedBoard } from './newTaskBoards.js';
import type { NewTaskForm } from './newTaskForm.js';
import type { PickerOption } from './pickerSections.js';
import { projectsByClient } from './projectGroups.js';
import { SearchPicker } from './SearchPicker.js';
import { TypeOption } from './TypeOption.js';

export function NewTaskFields({
  form,
  types,
  onBoardChange,
  onStageChange,
  onTypeChange,
  onProjectChange,
  isMissingProject,
}: {
  form: NewTaskForm;
  types: readonly TaskTypeResponse[];
  onBoardChange: (boardId: string | null) => void;
  onStageChange: (stageId: string) => void;
  onTypeChange: (typeId: string) => void;
  onProjectChange: (projectId: string) => void;
  /** Creating was refused for want of a project: the project field says so. */
  isMissingProject: boolean;
}) {
  return (
    <div className="new-task__fields">
      <BoardField boardId={form.boardId} onBoardChange={onBoardChange} />
      <span className="new-task__separator" aria-hidden="true">
        /
      </span>
      <StageField boardId={form.boardId} stageId={form.stageId} onStageChange={onStageChange} />
      <TypeField typeId={form.typeId} types={types} onTypeChange={onTypeChange} />
      <ProjectField
        projectId={form.projectId}
        onProjectChange={onProjectChange}
        isMissing={isMissingProject && form.projectId === null}
      />
    </div>
  );
}

/** A searchable picker in the header's look, named by its label, which is not shown. */
function HeaderPicker<Option extends PickerOption>({
  kind,
  ...picker
}: Omit<
  ComponentProps<typeof SearchPicker<Option>>,
  'labelId' | 'searchPlaceholder' | 'fieldClassName'
> & {
  /** Tipo and Projeto wear their own colour. */
  kind?: 'type' | 'project';
  searchPlaceholder?: string;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  return (
    <>
      <span id={labelId} className="visually-hidden">
        {picker.label}
      </span>
      <SearchPicker
        searchPlaceholder={t('picker.search')}
        {...picker}
        labelId={labelId}
        fieldClassName={kind ? `new-task-field new-task-field--${kind}` : 'new-task-field'}
      />
    </>
  );
}

/** The boards that take new tasks (newTaskBoards.ts). */
function BoardField({
  boardId,
  onBoardChange,
}: {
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
    <div className="new-task__field">
      <HeaderPicker
        label={t('newTask.board')}
        sections={[{ heading: null, options: boardsForNewTask(boards.data ?? []) }]}
        chosenId={boardId}
        placeholder={t('newTask.chooseBoard')}
        onPick={onBoardChange}
        fieldIcon={<BoardIcon />}
      />
    </div>
  );
}

/** The chosen board's columns, its Backlog first. */
function StageField({
  boardId,
  stageId,
  onStageChange,
}: {
  boardId: string | null;
  /** null: the board's Backlog, its first column. */
  stageId: string | null;
  onStageChange: (stageId: string) => void;
}) {
  const { t } = useTranslation();
  const board = useQuery({ ...boardQuery(boardId ?? ''), enabled: boardId !== null });
  const stages = board.data?.stages ?? [];
  return (
    <div className="new-task__field">
      <HeaderPicker
        label={t('newTask.stage')}
        sections={[{ heading: null, options: stages }]}
        chosenId={stageId ?? stages[0]?.id ?? null}
        placeholder={t('newTask.stage')}
        onPick={onStageChange}
      />
    </div>
  );
}

function TypeField({
  typeId,
  types,
  onTypeChange,
}: {
  typeId: string | null;
  types: readonly TaskTypeResponse[];
  onTypeChange: (typeId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="new-task__field new-task__field--type">
      <HeaderPicker
        kind="type"
        label={t('newTask.type')}
        sections={[{ heading: null, options: pickable(types, isHiddenType, typeId) }]}
        chosenId={typeId}
        placeholder={t('newTask.type')}
        onPick={onTypeChange}
        renderOption={(type) => <TypeOption type={type} />}
      />
    </div>
  );
}

function ProjectField({
  projectId,
  onProjectChange,
  isMissing,
}: {
  projectId: string | null;
  onProjectChange: (projectId: string) => void;
  isMissing: boolean;
}) {
  const { t } = useTranslation();
  const reasonId = useId();
  const projects = useQuery(projectsQuery);
  const clients = useQuery(clientsQuery);
  const sections = projectsByClient(
    pickable(projects.data ?? [], isClosedProject, projectId),
    clients.data ?? [],
    t('newTask.projectGeneral'),
  );
  return (
    <div className="new-task__field">
      <HeaderPicker
        kind="project"
        label={t('newTask.project')}
        sections={sections}
        chosenId={projectId}
        placeholder={t('newTask.projectPlaceholder')}
        searchPlaceholder={t('picker.searchProjects')}
        onPick={onProjectChange}
        fieldIcon={<Folder />}
        invalid={isMissing}
        {...(isMissing ? { describedBy: reasonId } : {})}
      />
      {isMissing && (
        <span id={reasonId} className="new-task__missing" role="alert">
          {t('newTask.projectRequired')}
        </span>
      )}
    </div>
  );
}
