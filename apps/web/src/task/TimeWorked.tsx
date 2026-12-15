// "Tempo nesta tarefa" in the details column, under the stage: the time worked, a bar, and the
// estimate, on one line as in Runrun.it (owner, 2026-12-15; the prototype, task.dc.html, had the
// time worked large and "de 8h estimadas" small after it). Both numbers are the buttons that change
// them, blue for whoever may: the time worked opens Ajustar tempo, for whoever may adjust their own
// hours and opens the task's board; the estimate opens EstimateEditor, and reads "Estimar" while
// there is none. The bar is green, orange near the estimate and red past it, and the line above
// says "Restam 3h50" or "Excedeu 3h30". An ongoing task (Contínua) has no estimate: its bar is
// striped, and nothing is left to count.
//
// The time worked is everyone's on the task, running timers included (spec §15). On a task a board
// rule created, the estimate's title says whose Planejamento it came from; one Planejamento had no
// hours for is in the warning colour (cross-board-chain.md §2).
import type { TaskPlanningResponse, TaskResponse, UpdateTaskBody } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClockOn } from '../components/icons.js';
import { useCan } from '../permissions/can.js';
import { taskPlanningQuery, taskTimeQuery } from '../queries.js';
import { taskWorkedSeconds } from '../time/timeTotals.js';
import { useNow } from '../time/useTimer.js';
import { AdjustTimeDialog } from './AdjustTimeDialog.js';
import { EstimateEditor } from './EstimateEditor.js';
import { taskRights } from './taskRights.js';
import {
  estimateStanding,
  formatWorked,
  workedPercent,
  workedStanding,
  type WorkedStanding,
} from './timeText.js';

export function TimeWorked({
  task,
  onChange,
}: {
  task: TaskResponse;
  onChange: (changes: UpdateTaskBody) => void;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const { data: taskTime } = useQuery(taskTimeQuery(task.number));
  const { data: planning } = useQuery(taskPlanningQuery(task.number));
  const plannedFrom = planning?.plannedFrom ?? null;
  const isRunning = taskTime?.people.some((person) => person.runningSince !== null) ?? false;
  const nowMs = useNow(isRunning);
  const workedMinutes = Math.floor(taskWorkedSeconds(taskTime, nowMs) / 60);
  const [isAdjusting, setAdjusting] = useState(false);
  const [isEditingEstimate, setEditingEstimate] = useState(false);
  const standing = estimateStanding(workedMinutes, task.estimateMinutes);
  const rights = taskRights(task);
  const mayAdjust = useCan('time.adjust_own') && task.canOpenBoard;
  const isOver = standing?.kind === 'over';
  const isPlanningMissing =
    plannedFrom !== null && task.estimateMinutes === null && !task.isOngoing;
  const worked = formatWorked(workedMinutes);
  const estimate = estimateText(task, rights.canEditContent, t);
  const editTitle = [
    t('timeWorked.editEstimate'),
    planningSource(plannedFrom, isPlanningMissing, t),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className="time-worked" aria-labelledby={headingId}>
      <div className="time-worked__head">
        <ClockOn />
        <h2 id={headingId} className="time-worked__title">
          {t('timeWorked.title')}
        </h2>
        {standing !== null && (
          <p className="time-worked__left" data-over={isOver || undefined}>
            {t(isOver ? 'timeWorked.over' : 'timeWorked.left', {
              time: formatWorked(standing.minutes),
            })}
          </p>
        )}
      </div>
      <div className="time-worked__line">
        <TimeNumber
          className="time-worked__worked"
          tone={isOver ? 'over' : undefined}
          text={worked}
          label={t('timeWorked.adjustFrom', { time: worked })}
          title={t('timeWorked.adjustShort')}
          popup="dialog"
          onClick={mayAdjust ? () => setAdjusting(true) : undefined}
        />
        {task.isOngoing ? (
          <OngoingBar />
        ) : (
          <WorkedBar
            percent={workedPercent(workedMinutes, task.estimateMinutes)}
            standing={workedStanding(workedMinutes, task.estimateMinutes)}
          />
        )}
        <TimeNumber
          className="time-worked__estimate"
          tone={isPlanningMissing ? 'missing' : undefined}
          text={estimate}
          label={t('timeWorked.editEstimateFrom', { estimate })}
          title={editTitle}
          isExpanded={isEditingEstimate}
          onClick={rights.canEditContent ? () => setEditingEstimate(!isEditingEstimate) : undefined}
        />
      </div>
      {rights.canEditContent && isEditingEstimate && (
        <EstimateEditor
          task={task}
          onSave={(changes) => onChange(changes)}
          onClose={() => setEditingEstimate(false)}
        />
      )}
      {isAdjusting && (
        <AdjustTimeDialog
          taskNumber={task.number}
          workedMinutes={workedMinutes}
          onClose={() => setAdjusting(false)}
        />
      )}
    </section>
  );
}

/** One of the line's two numbers: a button for whoever may change it, plain text for others. */
function TimeNumber({
  className,
  tone,
  text,
  label,
  title,
  popup,
  isExpanded,
  onClick,
}: {
  className: string;
  tone?: 'over' | 'missing';
  text: string;
  /** What pressing it does, with the number itself, for a screen reader. */
  label: string;
  title: string;
  popup?: 'dialog';
  isExpanded?: boolean;
  onClick?: () => void;
}) {
  const classes = `time-worked__number ${className}`;
  if (!onClick) {
    return (
      <span className={classes} data-tone={tone}>
        {text}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={classes}
      data-tone={tone}
      aria-label={label}
      title={title}
      aria-haspopup={popup}
      aria-expanded={isExpanded}
      onClick={onClick}
    >
      {text}
    </button>
  );
}

/** "10h00"; without one, "Estimar" for whoever may set it and "Sem estimativa" for others. */
function estimateText(
  task: Pick<TaskResponse, 'estimateMinutes' | 'isOngoing'>,
  canEdit: boolean,
  t: TFunction,
): string {
  if (task.isOngoing) return t('timeWorked.ongoingEstimate');
  if (task.estimateMinutes !== null) return formatWorked(task.estimateMinutes);
  return t(canEdit ? 'timeWorked.setEstimate' : 'timeWorked.noEstimate');
}

/** Where a rule-made task's hours came from, for the estimate's title; null for any other task. */
function planningSource(
  plannedFrom: TaskPlanningResponse['plannedFrom'],
  isMissing: boolean,
  t: TFunction,
): string | null {
  if (plannedFrom === null) return null;
  if (isMissing) return t('planning.missingFromPlanning');
  if (plannedFrom.taskNumber === null) return t('planning.fromHiddenPlanning');
  return t('planning.fromPlanning', { number: plannedFrom.taskNumber });
}

/** The time worked against the estimate: orange near it, red once past it. */
function WorkedBar({ percent, standing }: { percent: number; standing: WorkedStanding }) {
  const { t } = useTranslation();
  return (
    <div
      className="time-worked__bar"
      data-standing={standing}
      role="progressbar"
      aria-label={t('timeWorked.bar')}
      aria-valuetext={standing === 'over' ? t('timeWorked.overBar') : undefined}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span className="time-worked__fill" style={{ width: `${percent}%` }} />
    </div>
  );
}

/** No estimate to measure against: an indeterminate bar, striped. */
function OngoingBar() {
  const { t } = useTranslation();
  return (
    <div
      className="time-worked__bar time-worked__bar--ongoing"
      role="progressbar"
      aria-label={t('timeWorked.ongoingBar')}
      aria-valuetext={t('timeWorked.ongoing')}
    />
  );
}
