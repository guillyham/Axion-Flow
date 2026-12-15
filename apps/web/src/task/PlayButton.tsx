// Play or pause at the start of the details column's top row: a square button, blue, and green while
// the viewer's own timer runs (spec §15). Only an assignee (or anyone, on a task with no
// assignees) may press play (`canTrackTime`); for others it is disabled, and on a finished task
// it is not there. The time itself is in "Tempo nesta tarefa" (TimeWorked.tsx): the running clock
// this button had was taken out at the owner's request (2026-12-15).
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Pause, PlayOutline } from '../components/icons.js';
import { meQuery, taskTimeQuery } from '../queries.js';
import { timerIsCounting } from '../time/runningTime.js';
import { isMineRunning } from '../time/timeTotals.js';
import { useNow, useTimerActions } from '../time/useTimer.js';

export function PlayButton({
  taskNumber,
  isAllowed = true,
}: {
  taskNumber: number;
  /** False for someone who may not work on the task. */
  isAllowed?: boolean;
}) {
  const { t } = useTranslation();
  const viewerId = useQuery(meQuery).data?.id ?? null;
  const { data: time } = useQuery(taskTimeQuery(taskNumber));
  const timer = useTimerActions();
  const isRunning = isMineRunning(time, viewerId);
  const nowMs = useNow(isRunning);
  const canTrack = isAllowed && (time?.canTrackTime ?? false);
  const mine = time?.people.find(
    (person) => person.userId === viewerId && person.runningSince !== null,
  );
  const isOutsideShift = mine !== undefined && !timerIsCounting(mine.runningTime, nowMs);

  const label = isRunning ? t('taskTimer.pause') : t('taskTimer.start');
  const title = isOutsideShift ? t('taskTimer.outsideShift') : label;
  const toggle = () => {
    if (isRunning) timer.pause(taskNumber);
    else timer.start(taskNumber);
  };
  return (
    <button
      type="button"
      className="task-top-row__play"
      data-running={String(isRunning)}
      aria-label={label}
      title={canTrack ? title : t('taskTimer.cannotTrack')}
      disabled={!canTrack || timer.isPending}
      onClick={toggle}
    >
      {isRunning ? <Pause size={20} /> : <PlayOutline />}
    </button>
  );
}
