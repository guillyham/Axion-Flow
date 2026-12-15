// The timer pill at the start of the details column's top row (task.dc.html): play or pause and
// the time on the task ("1:42:07"), green while the viewer's own timer runs (spec §15). Everyone's
// time counts in the clock; only an assignee (or anyone, on a task with no assignees) may press
// play (`canTrackTime`), so for others the pill shows the time but is disabled.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Pause, Play } from '../components/icons.js';
import { meQuery, taskTimeQuery } from '../queries.js';
import { isMineRunning, taskWorkedSeconds } from '../time/timeTotals.js';
import { timerIsCounting } from '../time/runningTime.js';
import { useNow, useTimerActions } from '../time/useTimer.js';
import { formatTimerClock } from '../time/durationText.js';

export function TimerPill({
  taskNumber,
  isAllowed = true,
  isFinished = false,
}: {
  taskNumber: number;
  /** False for someone who may not work on the task: the time shows, play does not. */
  isAllowed?: boolean;
  isFinished?: boolean;
}) {
  const { t } = useTranslation();
  const viewerId = useQuery(meQuery).data?.id ?? null;
  const { data: time } = useQuery(taskTimeQuery(taskNumber));
  const timer = useTimerActions();
  const isAnyRunning = time?.people.some((person) => person.runningSince !== null) ?? false;
  const nowMs = useNow(isAnyRunning);
  const isRunning = isMineRunning(time, viewerId);
  const canTrack = isAllowed && (time?.canTrackTime ?? false);
  const mine = time?.people.find(
    (person) => person.userId === viewerId && person.runningSince !== null,
  );
  const waiting = mine && !timerIsCounting(mine.runningTime, nowMs);

  const label = isRunning ? t('taskTimer.pause') : t('taskTimer.start');
  const toggle = () => {
    if (isRunning) timer.pause(taskNumber);
    else timer.start(taskNumber);
  };
  if (isFinished)
    return (
      <span className="timer-pill">
        <span className="timer-pill__time">{formatTimerClock(taskWorkedSeconds(time, nowMs))}</span>
      </span>
    );

  return (
    <button
      type="button"
      className="timer-pill"
      data-running={String(isRunning)}
      aria-label={label}
      title={
        canTrack ? (waiting ? t('taskTimer.outsideShift') : label) : t('taskTimer.cannotTrack')
      }
      disabled={!canTrack || timer.isPending}
      onClick={toggle}
    >
      <span className="timer-pill__icon">{isRunning ? <Pause /> : <Play />}</span>
      <span className="timer-pill__time">{formatTimerClock(taskWorkedSeconds(time, nowMs))}</span>
    </button>
  );
}
