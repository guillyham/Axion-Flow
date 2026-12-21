// One task of an Eu list (eu.html): priority number (the drag handle in "Tarefas para mim"),
// number and title (a link to the task, so "Ao abrir uma tarefa" decides between going to its tab
// and staying on Eu, as on a board: task/TaskNavigationGuard.tsx) with "Abrir em janela" after it,
// type and where it lives, play and time, estimate bar, stage,
// due date, small counts and the ✓ that delivers it. The estimate is the task's own; the time
// comes from its board (eu/taskTimes.ts) and the counts from eu/taskCounts.ts.
import type { StageResponse, TaskListRowResponse, TaskTypeResponse } from '@rr/shared';
import type { DraggableAttributes, DraggableSyntheticListeners } from '@dnd-kit/core';
import { Link } from '@tanstack/react-router';
import type { CSSProperties, Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, CommentBubble, Pause, Paperclip, Play } from '../components/icons.js';
import { useCutTitleHint } from '../components/CutTitleHint.js';
import { stripeStyle, TypeChip } from '../components/TaskCardParts.js';
import type { TaskCounts } from './taskCounts.js';
import type { TaskTime } from './taskTimes.js';
import { formatHoursClock, formatMinutesAsHours } from '../time/durationText.js';
import { OpenInWindowButton } from '../task/OpenInWindowButton.js';
import type { Due } from './myTasks.js';

/** The drag handle's wiring from dnd-kit, when the list can be reordered. */
export type PriorityHandle = {
  attributes: DraggableAttributes;
  listeners: DraggableSyntheticListeners;
  setActivatorRef: (element: HTMLElement | null) => void;
};

export type TaskRowProps = {
  task: TaskListRowResponse;
  position: number;
  /** Only "Tarefas para mim" ranks tasks; the other lists show the number dimmed. */
  ranked: boolean;
  type: TaskTypeResponse | null;
  path: string;
  stage: StageResponse | null;
  time: TaskTime | undefined;
  counts: TaskCounts;
  due: Due | null;
  /** The day it was delivered, `dd/mm/aa`, when it was: ENTREGA shows it instead of the due day. */
  deliveredDay: string | null;
  isRunning: boolean;
  canDeliver: boolean;
  onTogglePlay: () => void;
  onDeliver: () => void;
  handle?: PriorityHandle;
  rowRef?: Ref<HTMLDivElement>;
  rowStyle?: CSSProperties;
  /** "Fica em primeiro" (`priorityOnPlay`): play put the running task first for good. */
  playStaysFirst?: boolean;
  /** Whether the list has its ENTREGA column ("Abertas" leaves it out: myTasks.ts). */
  showsDue?: boolean;
};

export function TaskRow(props: TaskRowProps) {
  const { task, type, path, isRunning, rowRef, rowStyle, showsDue = true } = props;
  const { t } = useTranslation();
  // One line with "…" (eu.css): the name span is what cuts the title.
  const titleHint = useCutTitleHint<HTMLAnchorElement>(task.title, (link) =>
    link.querySelector<HTMLElement>('.eu-row__name'),
  );
  return (
    <div
      role="listitem"
      ref={rowRef}
      className="eu-row"
      data-task-number={task.number}
      data-running={isRunning || undefined}
      style={{ ...rowStyle, ...stripeStyle(type) }}
    >
      <PriorityNumber {...props} />
      <div className="eu-row__task">
        <div className="eu-row__title-line">
          <Link
            ref={titleHint.anchor}
            to="/tasks/$number"
            params={{ number: String(task.number) }}
            className="eu-row__title"
            title={t('eu.openInTab')}
            {...titleHint.hoverProps}
          >
            <span className="eu-row__number">#{task.number}</span>
            <span className="eu-row__name">{task.title}</span>
            {task.isUrgent && (
              <span className="eu-row__urgent" title={t('eu.urgentTitle')}>
                {t('eu.urgent')}
              </span>
            )}
          </Link>
          <OpenInWindowButton number={task.number} className="eu-row__open-window" />
        </div>
        {titleHint.hint}
        <div className="eu-row__meta">
          {type && <TypeChip type={type} />}
          <span className="eu-row__path">{path}</span>
        </div>
      </div>
      <TimeCell {...props} />
      <EstimateCell task={task} workedSeconds={props.time?.workedSeconds ?? 0} />
      <div>
        {props.stage && (
          <span className="eu-stage" data-behaviour={props.stage.timeBehaviour}>
            <span className="eu-stage__dot" aria-hidden="true" />
            {props.stage.name}
          </span>
        )}
      </div>
      {showsDue && <DueCell due={props.due} deliveredDay={props.deliveredDay} />}
      <CountsCell counts={props.counts} />
      <button
        type="button"
        className="eu-row__deliver"
        aria-label={t('eu.deliver', { number: task.number })}
        title={t('eu.deliverTitle')}
        disabled={!props.canDeliver}
        onClick={props.onDeliver}
      >
        <Check size={15} />
      </button>
    </div>
  );
}

function PriorityNumber({
  task,
  position,
  ranked,
  handle,
  isRunning,
  playStaysFirst,
}: TaskRowProps) {
  const { t } = useTranslation();
  const runningTitle = playStaysFirst ? 'eu.priorityRunningStays' : 'eu.priorityRunning';
  if (!ranked || !handle) {
    return (
      <div className="eu-row__priority">
        <span className="eu-priority" data-ranked={ranked || undefined}>
          {position}
        </span>
      </div>
    );
  }
  return (
    <div className="eu-row__priority">
      <button
        type="button"
        ref={handle.setActivatorRef}
        className="eu-priority"
        data-ranked
        title={isRunning ? t(runningTitle) : t('eu.priority', { position })}
        aria-label={t('eu.priorityMove', { number: task.number })}
        {...handle.attributes}
        {...handle.listeners}
      >
        {position}
      </button>
    </div>
  );
}

function TimeCell({ task, time, isRunning, onTogglePlay }: TaskRowProps) {
  const { t } = useTranslation();
  const label = isRunning
    ? t('eu.pause', { number: task.number })
    : t('eu.play', { number: task.number });
  return (
    <div className="eu-row__time">
      {!task.isLocked && (
        <button
          type="button"
          className="eu-play"
          aria-label={label}
          aria-pressed={isRunning}
          onClick={onTogglePlay}
        >
          {isRunning ? <Pause /> : <Play />}
        </button>
      )}
      <div>
        <div className="eu-row__clock">{formatHoursClock(time?.workedSeconds ?? 0)}</div>
        <div className="eu-row__clock-note">
          {isRunning
            ? t(time?.isCounting === false ? 'eu.outsideShift' : 'eu.countingNowNote')
            : t('eu.counted')}
        </div>
      </div>
    </div>
  );
}

// The estimate is read from the task itself, so it shows before the board's time arrives.
function EstimateCell({
  task,
  workedSeconds,
}: {
  task: TaskListRowResponse;
  workedSeconds: number;
}) {
  const { t } = useTranslation();
  if (task.isOngoing) {
    return (
      <div className="eu-estimate">
        <div className="eu-estimate__text">
          <span>{t('eu.continuous')}</span>
          <span>{t('eu.noDelivery')}</span>
        </div>
        <div className="eu-estimate__bar" data-kind="continuous" aria-hidden="true" />
      </div>
    );
  }
  if (task.estimateMinutes === null) {
    return (
      <div className="eu-estimate">
        <div className="eu-estimate__text">
          <span>—</span>
        </div>
        <div className="eu-estimate__bar" aria-hidden="true" />
      </div>
    );
  }
  const estimate = task.estimateMinutes;
  const workedMinutes = workedSeconds / 60;
  const percent = estimate === 0 ? 0 : Math.round((workedMinutes / estimate) * 100);
  const isOver = estimate > 0 && workedMinutes > estimate;
  return (
    <div className="eu-estimate">
      <div className="eu-estimate__text">
        <span>{t('eu.estimateOf', { hours: formatMinutesAsHours(estimate) })}</span>
        <span data-over={isOver || undefined}>{isOver ? t('eu.over') : `${percent}%`}</span>
      </div>
      <div className="eu-estimate__bar" aria-hidden="true">
        <div
          className="eu-estimate__fill"
          data-over={isOver || undefined}
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </div>
    </div>
  );
}

function DueCell({ due, deliveredDay }: { due: Due | null; deliveredDay: string | null }) {
  const { t } = useTranslation();
  if (deliveredDay !== null) {
    return <div className="eu-due">{t('eu.due.delivered', { day: deliveredDay })}</div>;
  }
  if (!due) return <div className="eu-due eu-due--none">—</div>;
  const named = ['yesterday', 'today', 'tomorrow'].includes(due.day);
  const day = named ? t(`eu.due.${due.day}`) : due.day;
  return (
    <div className="eu-due" data-late={due.late || undefined}>
      {due.late ? t('eu.due.late', { day }) : t('eu.due.until', { day })}
    </div>
  );
}

function CountsCell({ counts }: { counts: TaskCounts }) {
  const { t } = useTranslation();
  return (
    <div className="eu-counts">
      {counts.comments > 0 && (
        <span title={t('eu.comments')}>
          <CommentBubble />
          {counts.comments}
        </span>
      )}
      {counts.checklistTotal > 0 && (
        <span title={t('eu.checklist')}>
          <Check />
          {counts.checklistDone}/{counts.checklistTotal}
        </span>
      )}
      {counts.files > 0 && (
        <span title={t('eu.files')}>
          <Paperclip />
          {counts.files}
        </span>
      )}
    </div>
  );
}
