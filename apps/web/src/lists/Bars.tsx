// The small bars of the Empresa lists: Atividade (one bar per day of the last week, the busiest
// day full height, with the hours beside it), Progresso (time worked against the estimate, green,
// amber, then red past 100%) and the shares of the project and client lists (Horas %, Tarefas %).
import { useTranslation } from 'react-i18next';
import { formatPaddedHours } from '../time/durationText.js';
import { activityHeights, progressLevel, progressPercent } from './listNumbers.js';

/**
 * Atividade: the week's bars and some hours. The hours say it all; the bars are decoration. A
 * project's or client's hours are the week's; a task's are all its time (`hint` says which).
 */
export function ActivityCell({
  seconds,
  byDay,
  hint,
}: {
  seconds: number;
  byDay: readonly number[];
  hint?: string;
}) {
  const { t } = useTranslation();
  return (
    <span className="activity" title={hint ?? t('projects.activityHint')}>
      <span className="activity__bars" aria-hidden="true">
        {activityHeights(byDay).map((height, index) => (
          <span
            key={index}
            className="activity__day"
            data-empty={height === 0 ? 'true' : undefined}
            style={{ '--height': height } as React.CSSProperties}
          />
        ))}
      </span>
      <span className="activity__hours">{formatPaddedHours(seconds)}</span>
    </span>
  );
}

/** Progresso of one task: the bar and its percent, or "Sem estimativa". */
export function ProgressCell({
  workedSeconds,
  estimateMinutes,
}: {
  workedSeconds: number;
  estimateMinutes: number | null;
}) {
  const { t } = useTranslation();
  const percent = progressPercent(workedSeconds, estimateMinutes);
  if (percent === null) return <span className="list-muted">{t('projects.tasks.noEstimate')}</span>;
  return <PercentBar percent={percent} />;
}

/** A share of a project or client list (Horas %, Tarefas %): the bar and its percent, or "-". */
export function PercentCell({ percent }: { percent: number | null }) {
  if (percent === null) return <span className="list-muted">-</span>;
  return <PercentBar percent={percent} />;
}

function PercentBar({ percent }: { percent: number }) {
  return (
    <span className="progress">
      <span className="progress__track" aria-hidden="true">
        <span
          className="progress__fill"
          data-level={progressLevel(percent)}
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </span>
      <span className="progress__percent" data-level={progressLevel(percent)}>
        {percent}%
      </span>
    </span>
  );
}

/** A share bar of Estatísticas (Tarefas, Horas): the amount, the percent and the bar. */
export function ShareBar({
  label,
  hint,
  amount,
  percent,
}: {
  label: string;
  hint: string;
  amount: string;
  percent: number;
}) {
  return (
    <div className="share-bar">
      <div className="share-bar__label" title={hint}>
        {label}
      </div>
      <div className="share-bar__numbers">
        <span>{amount}</span>
        <span>{percent}%</span>
      </div>
      <div
        className="share-bar__track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, percent)}
        aria-valuetext={`${amount} (${percent}%)`}
      >
        <span
          className="share-bar__fill"
          data-level={progressLevel(percent) === 'over' ? 'over' : 'on-track'}
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </div>
    </div>
  );
}
