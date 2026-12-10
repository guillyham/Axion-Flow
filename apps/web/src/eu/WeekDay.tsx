// One day of the Tempo week (eu-time.html): its label (with HOJE), a bar filled up to the goal
// line (red when below or above it, green when met), the hours, a note (folga, Férias, faltam 2h00,
// +0h29 · 106%, em andamento) and its Ajustar button, which shows the reason once the day is justified.
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { TimeDay } from './timeData.js';
import { formatMinutesAsHours } from '../time/durationText.js';
import { dayBarHeights, dayLabel, dayStatus, type DayStatus } from './week.js';

export function WeekDay({
  date,
  day,
  goal,
  biggestDay,
  isToday,
  isSelected,
  onPick,
  onAdjust,
}: {
  date: string;
  day: TimeDay | undefined;
  goal: number | null;
  /** The minutes of the week's biggest day: the full column when there is no goal. */
  biggestDay: number;
  isToday: boolean;
  isSelected: boolean;
  onPick: () => void;
  onAdjust: () => void;
}) {
  const { t } = useTranslation();
  const worked = day?.workedMinutes ?? 0;
  const status = dayStatus({
    worked,
    expected: day?.expectedMinutes ?? null,
    goal,
    isToday,
    offReason: day?.offReason ?? null,
  });
  const label = dayLabel(date);
  const isOff = status.kind === 'off' || status.kind === 'timeOff';
  const heights = dayBarHeights({ worked, goal: isOff ? 0 : goal, biggestDay });
  // Even a completely missing workday needs a visible red marker, while its number stays zero.
  const fill = status.kind === 'under' ? Math.max(6, heights.fill) : heights.fill;
  const over = heights.over;

  return (
    <div className="eu-day" data-selected={isSelected || undefined} data-status={status.kind}>
      <button
        type="button"
        className="eu-day__pick"
        aria-pressed={isSelected}
        aria-label={t('eu.time.seeDay', { day: label })}
        onClick={onPick}
      >
        <span className="eu-day__label">
          {label}
          {isToday && <span className="eu-day__today">{t('eu.time.todayBadge')}</span>}
        </span>
        <span className="eu-day__bar" aria-hidden="true">
          {!isOff && goal !== null && goal > 0 && <span className="eu-day__goal" />}
          {over > 0 && <span className="eu-day__over" style={{ height: `${over}px` }} />}
          <span
            className="eu-day__fill"
            data-capped={over > 0 || undefined}
            style={{ height: `${fill}px` }}
          />
        </span>
        <span className="eu-day__hours">{worked > 0 ? formatMinutesAsHours(worked) : '—'}</span>
        <span className="eu-day__note">{noteOf(status, t)}</span>
      </button>
      <button
        type="button"
        className="eu-day__adjust"
        data-justified={day?.justification ? true : undefined}
        data-under={status.kind === 'under' || undefined}
        onClick={onAdjust}
      >
        {day?.justification
          ? t('eu.time.justified', { reason: day.justification })
          : t('eu.time.adjust')}
      </button>
    </div>
  );
}

function noteOf(status: DayStatus, t: TFunction): string {
  switch (status.kind) {
    case 'off':
      return t('eu.time.off');
    case 'timeOff':
      return t('eu.time.timeOff');
    case 'today':
      return t('eu.time.inProgress');
    case 'under':
      return t('eu.time.missing', { hours: formatMinutesAsHours(status.missingMinutes) });
    case 'over':
      if (status.percent === null)
        return t('eu.time.overHours', { hours: formatMinutesAsHours(status.extraMinutes) });
      return t('eu.time.over', {
        hours: formatMinutesAsHours(status.extraMinutes),
        percent: status.percent,
      });
    case 'met':
      return t('eu.time.percent', { percent: status.percent });
    case 'unknown':
      return '';
  }
}
