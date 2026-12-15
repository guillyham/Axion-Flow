// The estimate and the time worked in the details column: the estimate large, with the pencil that
// changes it (EstimateEditor), and beside it, smaller, the time worked with the button that opens
// Ajustar tempo, for whoever may adjust their own hours and opens the task's board. Under them a bar
// of one against the other and "Restam 3h50" (past the estimate the bar turns red and the line says
// "Excedeu 3h30"). The prototype (task.dc.html) had the time worked large and "de 8h estimadas"
// small after it; people look here for the estimate and did not find it (owner, 2026-12-15). An
// ongoing task (Contínua) has no estimate: it shows a striped bar marked "contínua" and nothing
// left to count.
//
// The time worked is everyone's on the task, running timers included (spec §15). On a task a board
// rule created, the pencil's title says whose Planejamento the estimate came from; one Planejamento
// had no hours for reads "Sem estimativa" in the warning colour (cross-board-chain.md §2).
import type { TaskPlanningResponse, TaskResponse, UpdateTaskBody } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AdjustTime, Pencil } from '../components/icons.js';
import { useCan } from '../permissions/can.js';
import { taskPlanningQuery, taskTimeQuery } from '../queries.js';
import { taskWorkedSeconds } from '../time/timeTotals.js';
import { useNow } from '../time/useTimer.js';
import { AdjustTimeDialog } from './AdjustTimeDialog.js';
import { formatDuration } from './duration.js';
import { EstimateEditor } from './EstimateEditor.js';
import { taskRights } from './taskRights.js';
import { estimateStanding, formatWorked, workedPercent } from './timeText.js';

export function TimeWorked({
  task,
  onChange,
}: {
  task: TaskResponse;
  onChange: (changes: UpdateTaskBody) => void;
}) {
  const { t } = useTranslation();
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
  const editTitle = [
    t('timeWorked.editEstimate'),
    planningSource(plannedFrom, isPlanningMissing, t),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className="time-worked" aria-label={t('timeWorked.section')}>
      <div className="time-worked__figures">
        <div className="time-worked__figure">
          <h2 className="time-worked__label">{t('estimate.label')}</h2>
          <p className="time-worked__value">
            <Estimate task={task} isPlanningMissing={isPlanningMissing} />
            {rights.canEditContent && (
              <button
                type="button"
                className="time-worked__button"
                aria-label={t('timeWorked.editEstimate')}
                title={editTitle}
                aria-expanded={isEditingEstimate}
                onClick={() => setEditingEstimate(!isEditingEstimate)}
              >
                <Pencil size={16} />
              </button>
            )}
          </p>
        </div>
        <div className="time-worked__figure">
          <h2 className="time-worked__label">{t('timeWorked.title')}</h2>
          <p className="time-worked__value">
            <span className="time-worked__worked">{formatWorked(workedMinutes)}</span>
            {mayAdjust && (
              <button
                type="button"
                className="time-worked__button time-worked__adjust"
                aria-label={t('timeWorked.adjust')}
                title={t('timeWorked.adjustShort')}
                aria-haspopup="dialog"
                onClick={() => setAdjusting(true)}
              >
                <AdjustTime />
              </button>
            )}
          </p>
        </div>
      </div>
      {rights.canEditContent && isEditingEstimate && (
        <EstimateEditor
          task={task}
          onSave={(changes) => onChange(changes)}
          onClose={() => setEditingEstimate(false)}
        />
      )}
      {task.isOngoing ? (
        <OngoingBar />
      ) : (
        <WorkedBar percent={workedPercent(workedMinutes, task.estimateMinutes)} isOver={isOver} />
      )}
      {standing !== null && (
        <p className="time-worked__left" data-over={isOver || undefined}>
          {t(isOver ? 'timeWorked.over' : 'timeWorked.left', {
            time: formatWorked(standing.minutes),
          })}
        </p>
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

/** "8h", or in words "Sem estimativa" and, for an ongoing task, "Contínua". */
function Estimate({
  task,
  isPlanningMissing,
}: {
  task: Pick<TaskResponse, 'estimateMinutes' | 'isOngoing'>;
  isPlanningMissing: boolean;
}) {
  const { t } = useTranslation();
  if (!task.isOngoing && task.estimateMinutes !== null) {
    return <span className="time-worked__estimate">{formatDuration(task.estimateMinutes)}</span>;
  }
  const missing = isPlanningMissing ? ' time-worked__estimate--missing' : '';
  return (
    <span className={`time-worked__estimate time-worked__estimate--words${missing}`}>
      {t(task.isOngoing ? 'timeWorked.ongoingEstimate' : 'timeWorked.noEstimate')}
    </span>
  );
}

/** Where a rule-made task's hours came from, for the pencil's title; null for any other task. */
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

/** The time worked against the estimate; red once past it. */
function WorkedBar({ percent, isOver }: { percent: number; isOver: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      className="time-worked__bar"
      data-over={isOver || undefined}
      role="progressbar"
      aria-label={t('timeWorked.bar')}
      aria-valuetext={isOver ? t('timeWorked.overBar') : undefined}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span className="time-worked__fill" style={{ width: `${percent}%` }} />
    </div>
  );
}

/** No estimate to measure against: an indeterminate bar, striped, marked "contínua". */
function OngoingBar() {
  const { t } = useTranslation();
  return (
    <div
      className="time-worked__bar time-worked__bar--ongoing"
      role="progressbar"
      aria-label={t('timeWorked.ongoingBar')}
      aria-valuetext={t('timeWorked.ongoing')}
    >
      <span className="time-worked__ongoing-label" aria-hidden="true">
        {t('timeWorked.ongoing')}
      </span>
    </div>
  );
}
