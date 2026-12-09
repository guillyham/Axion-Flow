// A task's time on the board: inline at the end of a card's chip row, the bar along the card's
// bottom edge, and the time spent on a done column's box. On the card, left to right:
// - my running timer: a green pause button and the clock, the task's total so far ("0:03:14"),
//   so play after a pause carries on from the time already counted;
// - someone else's: a green dot named "Ana trabalhando agora", and the clock;
// - no timer: a play button, then the hours worked ("0h48", or "4h10 de 8h" with an estimate)
//   once there are any.
// The play button shows only for whoever may track time on the task: its assignees, or anyone
// when nobody is assigned (`canTrackTime`, @rr/shared). A card with no time, no timer and no
// button shows nothing here, so an untouched card stays short. Red once the work passes the
// estimate. Time is real (src/time, ticking from the running timers' start).
// The bar (board.dc.html: the Play field is "também o cronômetro e a barra de progresso") fills
// with the share of the estimate worked, green, and turns red past it; there is none without an
// estimate or on an ongoing task.
import type { TaskCardResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { formatShortHours, formatTimerClock } from '../time/durationText.js';
import { cardTimeBar, timeProgress } from '../board/cardTime.js';
import { useCardTime, type CardTime } from '../time/useCardTime.js';
import { useTimerActions } from '../time/useTimer.js';
import { PauseFilled, PlayFilled } from './icons.js';

export function CardTimer({ task }: { task: TaskCardResponse }) {
  const time = useCardTime(task);
  const { isOver } = timeProgress(time);
  const hasTime = time.workedSeconds > 0 || time.runner !== null;
  if (!hasTime && !time.canTrack) return null;
  const classes = ['card-timer'];
  if (time.runner !== null) classes.push('is-running');
  if (isOver) classes.push('is-over');
  return (
    <span className={classes.join(' ')}>
      <TimerControl task={task} time={time} />
      {hasTime && time.runner === null && <WorkedTime time={time} />}
    </span>
  );
}

function TimerControl({ task, time }: { task: TaskCardResponse; time: CardTime }) {
  const { t } = useTranslation();
  const timer = useTimerActions();
  const { runner } = time;
  if (runner === null) {
    if (!time.canTrack) return null;
    return (
      <button
        type="button"
        className="card-timer__button"
        aria-label={t('card.play', { number: task.number })}
        disabled={timer.isPending}
        onClick={() => timer.start(task.number)}
      >
        <PlayFilled />
      </button>
    );
  }
  const clock = <span className="card-timer__clock">{formatTimerClock(runner.clockSeconds)}</span>;
  if (runner.kind === 'me') {
    return (
      <>
        <button
          type="button"
          className="card-timer__button card-timer__button--running"
          aria-label={t('card.pause', { number: task.number })}
          title={runner.isCounting ? undefined : t('taskTimer.outsideShift')}
          disabled={timer.isPending}
          onClick={() => timer.pause(task.number)}
        >
          <PauseFilled />
        </button>
        {clock}
      </>
    );
  }
  const label = t(runner.isCounting ? 'card.runningFor' : 'card.waitingForShift', {
    name: runner.name,
  });
  return (
    <>
      <span className="card-timer__dot" title={label} role="img" aria-label={label}>
        <span aria-hidden="true" />
      </span>
      {clock}
    </>
  );
}

/** The thin bar of time worked against the estimate along the bottom of a card. */
export function CardTimeBar({ task }: { task: TaskCardResponse }) {
  const { t } = useTranslation();
  const time = useCardTime(task);
  const bar = cardTimeBar({ ...time, isOngoing: task.isOngoing });
  if (bar === null || time.estimateSeconds === null) return null;
  const timeOf = t('card.timeOf', {
    worked: formatShortHours(time.workedSeconds),
    estimate: formatShortHours(time.estimateSeconds),
  });
  return (
    <div
      className="card-time-bar"
      data-over={bar.isOver || undefined}
      role="progressbar"
      aria-label={t('card.timeBar', { number: task.number })}
      aria-valuenow={bar.percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={bar.isOver ? t('card.timeBarOver', { time: timeOf }) : timeOf}
    >
      <span className="card-time-bar__fill" style={{ width: `${bar.percent}%` }} />
    </div>
  );
}

/** "0h48", or "4h10 de 8h" when the task has an estimate. */
function WorkedTime({ time }: { time: CardTime }) {
  const { t } = useTranslation();
  const worked = formatShortHours(time.workedSeconds);
  if (time.estimateSeconds === null) return <span className="card-timer__worked">{worked}</span>;
  const estimate = formatShortHours(time.estimateSeconds);
  return <span className="card-timer__worked">{t('card.timeOf', { worked, estimate })}</span>;
}

/** An open done column's "5h45 de 6h" (done-open.html), red when over the estimate. */
export function DoneTime({ task }: { task: TaskCardResponse }) {
  const { t } = useTranslation();
  const time = useCardTime(task);
  const worked = formatShortHours(time.workedSeconds);
  const { isOver } = timeProgress(time);
  const text =
    time.estimateSeconds === null
      ? worked
      : t('card.timeOf', { worked, estimate: formatShortHours(time.estimateSeconds) });
  return <span className={isOver ? 'done-row__time is-over' : 'done-row__time'}>{text}</span>;
}
