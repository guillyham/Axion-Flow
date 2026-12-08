// "Vai para" in Tarefas encadeadas (owner request 2026-12-03, moved from Planejamento when the two
// sections merged): where a "Criar em outro quadro" rule creates its task. It is the rule's target
// unless the task chooses another board for itself; the rows then follow that board's Tarefas
// seguintes. Once the rule has created its task it becomes a record of where it went ("Foi para
// Ciclo 162: #3"), as the Registro has it, and no longer changes. "Projeto" (ChainProject.tsx), the
// project of the task the rule creates, and "Título" (ChainTitle.tsx), its title, sit under it and
// behave the same way.
import type { BoardListItemResponse } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { api } from '../api.js';
import { newestNumberFirst } from '../components/boardOrder.js';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import { ownWrites } from '../live/ownWrites.js';
import { boardsQuery, keys } from '../queries.js';
import { ChainProject } from './ChainProject.js';
import { ChainTitle } from './ChainTitle.js';
import { LogTaskLink } from './LogTaskLink.js';
import type { PlanningGroup as Group } from './planningRows.js';

/**
 * "Vai para a sprint atual: Sprint 161", or the fixed board, or the board chosen on this task, or
 * that there is none today.
 */
function goesToText(t: TFunction, group: Group): string {
  if (group.chosenBoardId !== null) {
    if (group.target === null) return t('planning.chosenUnavailable');
    return t('planning.goesToChosen', { board: group.target.name });
  }
  if (group.target === null) return t('planning.goesNowhere');
  if (group.targetMode === 'current_sprint') {
    return t('planning.goesToSprint', { board: group.target.name });
  }
  return t('planning.goesToBoard', { board: group.target.name });
}

/**
 * "Vai para", "Projeto" and "Título" for one rule, under the rule's name when several rules act on the task:
 * a record of where the task went once the rule created it; before that, the selects for whoever
 * may edit the task, or the same words as text for anyone else.
 */
export function ChainDestination({
  taskNumber,
  sourceBoardId,
  sourceProjectId,
  sourceTitle,
  group,
  canEdit,
  showsName,
}: {
  taskNumber: number;
  /** The task's own board, never a place to send it. */
  sourceBoardId: string;
  /** The task's own project, where the rule's task goes unless another is chosen. */
  sourceProjectId: string | null;
  /** The task's own title, which the rule's task takes unless another is planned. */
  sourceTitle: string;
  group: Group;
  canEdit: boolean;
  showsName: boolean;
}) {
  return (
    <div className="planning__group">
      {showsName && <p className="planning__group-name">{group.automationName}</p>}
      <Destination
        taskNumber={taskNumber}
        sourceBoardId={sourceBoardId}
        group={group}
        canEdit={canEdit}
      />
      <ChainProject
        taskNumber={taskNumber}
        sourceProjectId={sourceProjectId}
        group={group}
        canEdit={canEdit}
      />
      <ChainTitle
        taskNumber={taskNumber}
        sourceTitle={sourceTitle}
        group={group}
        canEdit={canEdit}
      />
    </div>
  );
}

function Destination({
  taskNumber,
  sourceBoardId,
  group,
  canEdit,
}: {
  taskNumber: number;
  sourceBoardId: string;
  group: Group;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  if (group.createdTask !== null) return <CreatedRecord created={group.createdTask} />;
  if (canEdit) {
    return <TargetField taskNumber={taskNumber} sourceBoardId={sourceBoardId} group={group} />;
  }
  return <p className="planning__goes">{goesToText(t, group)}</p>;
}

/** "Foi para Ciclo 162: #3 Título", the task linked; a hidden task or removed board is left out. */
function CreatedRecord({ created }: { created: NonNullable<Group['createdTask']> }) {
  const { t } = useTranslation();
  const task = created.number === null ? null : <LogTaskLink number={created.number} />;
  if (created.boardName === null) {
    return (
      <p className="planning__goes planning__went">
        {task === null ? (
          t('planning.wentHidden')
        ) : (
          <Trans t={t} i18nKey="planning.wentNoBoard" components={{ task }} />
        )}
      </p>
    );
  }
  return (
    <p className="planning__goes planning__went">
      {task === null ? (
        t('planning.wentToHidden', { board: created.boardName })
      ) : (
        <Trans
          t={t}
          i18nKey="planning.wentTo"
          values={{ board: created.boardName }}
          components={{ task }}
        />
      )}
    </p>
  );
}

/** What the first option says: the rule's own target, as it stands today. */
function ruleTargetText(t: TFunction, group: Group): string {
  const board = group.ruleTarget?.name;
  if (group.targetMode === 'current_sprint') {
    return board ? t('planning.ruleSprint', { board }) : t('planning.ruleSprintNone');
  }
  return board ? t('planning.ruleBoard', { board }) : t('planning.ruleBoardNone');
}

/**
 * The boards this task may go to instead: those that take new tasks, newest sprint first, without
 * the task's own board or the rule's target (the first option already is it). A chosen board that
 * stopped taking tasks stays listed, so the select still shows what was chosen.
 */
function choosableBoards(
  boards: readonly BoardListItemResponse[],
  sourceBoardId: string,
  group: Group,
): BoardListItemResponse[] {
  const isChosen = (board: BoardListItemResponse) => board.id === group.chosenBoardId;
  const isRuleTarget = (board: BoardListItemResponse) => board.id === group.ruleTarget?.id;
  const open = boards.filter(
    (board) =>
      isChosen(board) ||
      (board.acceptsNewTasks && board.id !== sourceBoardId && !isRuleTarget(board)),
  );
  return newestNumberFirst(open);
}

/**
 * "Vai para": the rule's target, or a board chosen for this task only. Saved as soon as it is
 * picked; the first option gives the choice back to the rule.
 */
function TargetField({
  taskNumber,
  sourceBoardId,
  group,
}: {
  taskNumber: number;
  sourceBoardId: string;
  group: Group;
}) {
  const { t } = useTranslation();
  const selectId = useId();
  const client = useQueryClient();
  const { data: boards = [] } = useQuery(boardsQuery);
  const save = useMutation({
    mutationFn: (boardId: string | null) =>
      api.setPlannedTarget(taskNumber, group.automationId, boardId),
    onSuccess: (planning) => {
      ownWrites.rememberPlanningSaved(taskNumber);
      client.setQueryData(keys.taskPlanning(taskNumber), planning);
    },
  });
  // The rule's own target first, then the boards this task may choose instead.
  const choices: SelectChoice[] = [
    { value: '', label: ruleTargetText(t, group) },
    ...choosableBoards(boards, sourceBoardId, group).map((board) => ({
      value: board.id,
      label: board.name,
    })),
  ];

  return (
    <div className="planning__target">
      <label htmlFor={selectId}>{t('planning.goesTo')}</label>
      <SelectField
        id={selectId}
        label={t('planning.goesTo')}
        className="planning__target-select"
        value={group.chosenBoardId ?? ''}
        choices={choices}
        disabled={save.isPending}
        onChange={(boardId) => save.mutate(boardId || null)}
      />
      {group.chosenBoardId !== null && (
        <small className="planning__target-note">
          {group.target === null ? t('planning.chosenUnavailable') : t('planning.chosenHere')}
        </small>
      )}
      {save.isError && (
        <span className="planning__error" role="alert">
          {save.error.message}
        </span>
      )}
    </div>
  );
}
