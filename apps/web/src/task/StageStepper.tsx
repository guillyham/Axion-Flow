// The stage stepper (task.dc.html): back to the previous stage, the current stage (a click lists
// every stage of the board), forward to the next one, then Entregar, straight to the board's
// delivery stage (owner request 2026-12-09; the prototype has no such button). Moving here is the
// same move as on the board. Someone who may not move the task (a follower, or without the
// switches) sees the stage's name.
import {
  mayReopenTask,
  type BoardDetailResponse,
  type StageResponse,
  type TaskResponse,
} from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { meQuery } from '../queries.js';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronLeft, ChevronRight, Deliver } from '../components/icons.js';
import { deliveryStage, stageNeighbours } from './stages.js';
import { taskRights } from './taskRights.js';
import { usePopover } from './usePopover.js';
import { useScreenPlacement } from '../components/useScreenPlacement.js';

export function StageStepper({
  task,
  board,
  isMoving,
  onMove,
}: {
  task: TaskResponse;
  board: BoardDetailResponse | null;
  isMoving: boolean;
  onMove: (stageId: string) => void;
}) {
  const me = useQuery(meQuery).data;
  const mayReopen = me
    ? mayReopenTask(
        me.profile,
        me.id,
        task.assignees.map((person) => person.id),
      )
    : false;
  if (!taskRights(task).canWorkOnBoard || (task.isLocked && !mayReopen))
    return <StageName task={task} board={board} />;
  return <Stepper task={task} board={board} isMoving={isMoving} onMove={onMove} />;
}

/** The stage the task is in, read only. */
function StageName({ task, board }: { task: TaskResponse; board: BoardDetailResponse | null }) {
  const { t } = useTranslation();
  const behaviour = board?.stages.find((stage) => stage.id === task.stageId)?.timeBehaviour;
  return (
    <div className="stage-stepper stage-stepper--read-only">
      <div className="stage-stepper__bar">
        <p className="stage-stepper__current">
          <span className="stage-dot" data-behaviour={behaviour} aria-hidden="true" />
          <span className="visually-hidden">{t('stage.title')}: </span>
          <span className="stage-stepper__name">{task.stageName}</span>
        </p>
      </div>
    </div>
  );
}

function Stepper({
  task,
  board,
  isMoving,
  onMove,
}: {
  task: TaskResponse;
  board: BoardDetailResponse | null;
  isMoving: boolean;
  onMove: (stageId: string) => void;
}) {
  const { t } = useTranslation();
  const menu = usePopover();
  // Under the whole stepper, as wide as it, and inside the window: at 450 px it ran off the bottom.
  const list = useScreenPlacement(menu.open, menu.root, {
    alignment: 'start',
    matchWidth: true,
    belowOnly: true,
  });
  const stages = board?.stages ?? [];
  const current = stages.find((stage) => stage.id === task.stageId);
  const { previous, next } = stageNeighbours(stages, task.stageId);
  const currentName = current?.name ?? t('app.loading');

  const moveTo = (stageId: string) => {
    menu.setOpen(false);
    if (stageId !== task.stageId) onMove(stageId);
  };

  return (
    <div className="stage-stepper" ref={menu.root} onKeyDown={menu.onKeyDown}>
      <div className="stage-stepper__bar" aria-busy={isMoving || undefined}>
        <button
          type="button"
          className="stage-stepper__back"
          aria-label={previous ? t('stage.back', { name: previous.name }) : t('stage.noBack')}
          title={previous ? t('stage.back', { name: previous.name }) : undefined}
          disabled={!previous || isMoving}
          onClick={() => previous && onMove(previous.id)}
        >
          <ChevronLeft size={18} />
        </button>
        <button
          type="button"
          ref={menu.button}
          className="stage-stepper__current"
          aria-label={t('stage.current', { name: currentName })}
          aria-haspopup="menu"
          aria-expanded={menu.open}
          disabled={!current}
          onClick={() => menu.setOpen(!menu.open)}
        >
          <span className="stage-dot" data-behaviour={current?.timeBehaviour} aria-hidden="true" />
          <span className="stage-stepper__name">{currentName}</span>
          <ChevronDown size={14} />
        </button>
        <button
          type="button"
          className="stage-stepper__next"
          aria-label={next ? t('stage.next', { name: next.name }) : t('stage.noNext')}
          disabled={!next || isMoving}
          onClick={() => next && onMove(next.id)}
        >
          <span className="stage-stepper__name">{next?.name ?? t('stage.last')}</span>
          <ChevronRight size={16} />
        </button>
        {board && <DeliverButton task={task} stages={stages} isMoving={isMoving} onMove={onMove} />}
      </div>
      {menu.open && board && (
        <div
          className="stage-menu"
          role="menu"
          aria-label={t('stage.list', { board: board.name })}
          ref={list.list}
          style={list.placement}
        >
          {stages.map((stage) => (
            <button
              key={stage.id}
              type="button"
              role="menuitemradio"
              aria-checked={stage.id === task.stageId}
              className="stage-menu__item"
              autoFocus={stage.id === task.stageId}
              onClick={() => moveTo(stage.id)}
            >
              <span className="stage-dot" data-behaviour={stage.timeBehaviour} aria-hidden="true" />
              {stage.name}
              <span className="stage-menu__note">{t(`timeBehaviour.${stage.timeBehaviour}`)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Entregar: the same move as picking the delivery stage in the list, so the column rules, the
 * delivery prompt, the chain and the time stopping all follow (useStageMove, useTaskActions). A
 * task already in a `done` stage (delivered or aborted) has nothing to deliver. A board without a
 * delivery stage keeps the button, greyed out and still focusable, so its title says why. It is
 * an icon, as wide as the back button: with a word it squeezed the current stage's name to two
 * letters in the task screen's column.
 */
function DeliverButton({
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
      className="stage-stepper__deliver"
      aria-label={t('stage.deliver')}
      title={title}
      aria-disabled={delivery ? undefined : true}
      disabled={isMoving}
      onClick={() => delivery && onMove(delivery.id)}
    >
      <Deliver />
    </button>
  );
}
