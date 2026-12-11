// Tempo trabalhado in the details column (task.dc.html): the time worked in big type, "de 8h
// estimadas", a bar against the estimate and "Restam 3h50" (past the estimate the bar turns red and
// the line says "Excedeu 3h30"); the button on the right, for whoever may adjust their own hours
// and opens the task's board, opens Ajustar tempo. The estimate is the task's own and can be
// changed here (EstimateEditor). An ongoing task (Contínua) has no estimate: it shows a striped bar
// marked "contínua" and nothing left to count.
//
// The time worked is everyone's on the task, running timers included (spec §15). A task a board
// rule created says whose Planejamento its estimate came from ("do Planejamento de" and the source
// task), or that Planejamento had none for it ("sem estimativa do planejamento";
// cross-board-chain.md §2).
import type { TaskPlanningResponse, TaskResponse, UpdateTaskBody } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AdjustTime } from '../components/icons.js';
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

  return (
    <section className="time-worked" aria-labelledby={headingId}>
      <div className="time-worked__head">
        <h2 className="time-worked__heading" id={headingId}>
          {t('timeWorked.title')}
        </h2>
        {mayAdjust && (
          <button
            type="button"
            className="time-worked__adjust"
            aria-label={t('timeWorked.adjust')}
            title={t('timeWorked.adjustShort')}
            aria-haspopup="dialog"
            onClick={() => setAdjusting(true)}
          >
            <AdjustTime />
          </button>
        )}
      </div>
      <p className="time-worked__total">
        <span className="time-worked__worked">{formatWorked(workedMinutes)}</span>
        {rights.canEditContent ? (
          <button
            type="button"
            className="time-worked__estimate"
            title={t('timeWorked.editEstimate')}
            aria-expanded={isEditingEstimate}
            onClick={() => setEditingEstimate(!isEditingEstimate)}
          >
            <EstimateText task={task} plannedFrom={plannedFrom} />
          </button>
        ) : (
          <span className="time-worked__estimate">
            <EstimateText task={task} plannedFrom={plannedFrom} />
          </span>
        )}
      </p>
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

/**
 * "de 8h estimadas", "sem estimativa" or, for an ongoing task, "tarefa contínua"; for a task a
 * board rule created, also where the hours came from or that they were missing.
 */
function EstimateText({
  task,
  plannedFrom,
}: {
  task: Pick<TaskResponse, 'estimateMinutes' | 'isOngoing'>;
  plannedFrom: TaskPlanningResponse['plannedFrom'];
}) {
  const { t } = useTranslation();
  if (task.isOngoing) return <>{t('timeWorked.ongoingEstimate')}</>;
  if (task.estimateMinutes === null) {
    if (plannedFrom === null) return <>{t('timeWorked.noEstimate')}</>;
    return (
      <span className="time-worked__planning-missing">{t('planning.missingFromPlanning')}</span>
    );
  }
  const estimate = t('timeWorked.ofEstimate', { estimate: formatDuration(task.estimateMinutes) });
  if (plannedFrom === null) return <>{estimate}</>;
  const source =
    plannedFrom.taskNumber === null
      ? t('planning.fromHiddenPlanning')
      : t('planning.fromPlanning', { number: plannedFrom.taskNumber });
  return <>{`${estimate} · ${source}`}</>;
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
