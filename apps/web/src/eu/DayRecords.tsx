// "Registros do dia" under the Tempo week (eu-time.html): the day picked, its total against the
// goal (or "Férias" on a day of time off), "Ajustar este dia" ("Justificar este dia" for someone who
// may only do that), and one line per counted period (span, task, source, duration).
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { DayChange } from './dayChanges.js';
import type { TimeDay, TimeEntry } from './timeData.js';
import { formatMinutesAsHours } from '../time/durationText.js';
import { shortDate, weekdayName } from './week.js';

function clockTime(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function DayRecords({
  date,
  day,
  goal,
  changes,
  onAdjust,
}: {
  date: string;
  day: TimeDay | undefined;
  goal: number | null;
  /** What the person may change about the day; none: no button. */
  changes: readonly DayChange[];
  onAdjust: () => void;
}) {
  const { t } = useTranslation();
  const worked = formatMinutesAsHours(day?.workedMinutes ?? 0);
  const total = dayTotal(day, worked, goal, t);
  const justified = day?.justification
    ? t('eu.time.dayJustified', { reason: day.justification })
    : '';
  const entries = day?.entries ?? [];

  return (
    <section aria-label={t('eu.time.dayRecords')} className="eu-records">
      <div className="eu-records__head">
        <h2 className="eu-records__title">{`${shortDate(date)}, ${weekdayName(date)}`}</h2>
        <span className="eu-records__total">{total + justified}</span>
        {changes[0] && (
          <button type="button" className="eu-records__adjust" onClick={onAdjust}>
            {t(`eu.time.changeDay.${changes[0]}`)}
          </button>
        )}
      </div>
      <div className="eu-records__list">
        {entries.map((entry) => (
          <EntryLine key={entry.id} entry={entry} />
        ))}
        {entries.length === 0 && <p className="eu-records__empty">{t('eu.time.noRecords')}</p>}
      </div>
    </section>
  );
}

/** "6h08 de 8h30"; "0h30 · Férias" on a day of time off; "1h00 · folga" on another day off. */
function dayTotal(day: TimeDay | undefined, worked: string, goal: number | null, t: TFunction) {
  if (day?.offReason === 'timeOff') return t('eu.time.dayTimeOff', { worked });
  if (day?.expectedMinutes === 0) return t('eu.time.dayOff', { worked });
  return t('eu.time.dayOf', { worked, goal: goal === null ? '—' : formatMinutesAsHours(goal) });
}

function EntryLine({ entry }: { entry: TimeEntry }) {
  const { t } = useTranslation();
  const isRunning = entry.endedAt === null && entry.source === 'timer';
  const span = spanLabel(entry, isRunning, t);
  const source = sourceLabel(entry, isRunning, t);
  return (
    <div className="eu-entry" data-running={isRunning || undefined}>
      <span className="eu-entry__span">{span}</span>
      <span className="eu-entry__task">
        <span className="eu-entry__number">#{entry.taskNumber}</span> {entry.taskTitle}
      </span>
      <span className="eu-entry__source">{source}</span>
      <span className="eu-entry__duration">{formatMinutesAsHours(entry.minutes)}</span>
    </div>
  );
}

/** "08:30 – 10:05", "14:20 – agora" while the timer runs, "—" for a manual period. */
function spanLabel(entry: TimeEntry, isRunning: boolean, t: TFunction): string {
  if (entry.startedAt === null) return '—';
  const end = isRunning ? t('eu.time.now') : clockTime(entry.endedAt ?? entry.startedAt);
  return `${clockTime(entry.startedAt)} – ${end}`;
}

function sourceLabel(entry: TimeEntry, isRunning: boolean, t: TFunction): string {
  if (entry.source === 'manual') return t('eu.time.manual');
  if (entry.source === 'imported') return t('eu.time.imported');
  return isRunning ? t('eu.time.timerRunning') : t('eu.time.timer');
}
