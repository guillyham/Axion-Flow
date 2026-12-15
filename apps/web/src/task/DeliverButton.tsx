// Entregar in the task screen's top row, right before Urgente (owner requests 2026-12-09: first at
// the end of the stage stepper, then "the finish task can go before" Urgente; 2026-12-15: with its
// word, as people missed the icon alone). One click moves the
// task straight to the board's delivery stage; the prototype has no such button.
import type { StageResponse, TaskResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { Deliver } from '../components/icons.js';
import { deliveryStage } from './stages.js';

/**
 * The same move as picking the delivery stage in the stage stepper's list, so the column rules,
 * the delivery prompt, the chain and the time stopping all follow (useStageMove, useTaskActions),
 * and so does the question about unsaved description edits (useDeliveryCheck). A task already in a
 * `done` stage (delivered or aborted) has nothing to deliver. A board without a delivery stage
 * keeps the button, greyed out and still focusable, so its title says why.
 */
export function DeliverButton({
  task,
  stages,
  isMoving,
  onMove,
}: {
  task: TaskResponse;
  stages: readonly StageResponse[];
  isMoving: boolean;
  onMove: (stageId: string) => void;
}) {
  const { t } = useTranslation();
  const current = stages.find((stage) => stage.id === task.stageId);
  if (current?.timeBehaviour === 'done') return null;

  const delivery = deliveryStage(stages);
  const title = delivery
    ? t('stage.deliverTo', { name: delivery.name })
    : t('stage.noDeliveryStage');
  return (
    <button
      type="button"
      className="task-top-row__deliver"
      title={title}
      aria-disabled={delivery ? undefined : true}
      disabled={isMoving}
      onClick={() => delivery && onMove(delivery.id)}
    >
      <Deliver />
      {t('stage.deliver')}
    </button>
  );
}
