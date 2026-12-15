// The details column of the task screen (task.dc.html, right side): the top row (timer, Entregar,
// urgency, copy link, the ⋯ menu), the stage stepper, the summary (project, board, type, tags, then dates,
// assignees, followers), Tempo trabalhado, Planejamento (only where a board rule creates tasks
// from this one) and, at the foot, the chained tasks. Every change saves at once.
import type { BoardDetailResponse, TaskResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { ChainPanel } from './ChainPanel.js';
import { StageStepper } from './StageStepper.js';
import { TaskSummary } from './TaskSummary.js';
import { TaskTopRow } from './TaskTopRow.js';
import { TimeWorked } from './TimeWorked.js';
import type { TaskActions } from './useTaskActions.js';

export function TaskDetails({
  task,
  board,
  actions,
  onMoveToStage,
  onDeleted,
  onMoveToMini,
}: {
  task: TaskResponse;
  board: BoardDetailResponse | null;
  actions: TaskActions;
  /** A move from the stage stepper or Entregar; it asks why first when it reopens the task
   * (useStageMove), and before a delivery drops unsaved description edits (useDeliveryCheck). */
  onMoveToStage: (stageId: string) => void;
  onDeleted: () => void;
  /** Only on the task tab: "Mover para mini janela". */
  onMoveToMini?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <aside className="task-details" aria-label={t('taskScreen.details')}>
      <div className="task-details__head">
        <TaskTopRow
          task={task}
          board={board}
          actions={actions}
          onMoveToStage={onMoveToStage}
          onDeleted={onDeleted}
          onMoveToMini={onMoveToMini}
        />
        <StageStepper
          task={task}
          board={board}
          isMoving={actions.isMoving}
          onMove={onMoveToStage}
        />
        <TimeWorked task={task} onChange={actions.update} />
      </div>
      <TaskSummary
        task={task}
        stages={board?.stages ?? []}
        onChange={actions.update}
        onMoveToBoard={actions.moveToBoard}
      />
      <ChainPanel
        task={task}
        creatingFollowupId={actions.creatingFollowupId}
        onCreate={actions.createFollowup}
      />
    </aside>
  );
}
