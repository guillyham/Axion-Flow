// A pt-BR day picker for the task's dates (task.dc.html shows the day as "30/11, seg"; a native
// date field would show mm/dd/yyyy in an English browser). One month at a time, weeks from Sunday,
// the picked day filled and today ringed. Picking a day saves it; "Tirar a data" clears it.
import { useState, type CSSProperties, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from '../components/icons.js';
import { isoFromDay, localDay, monthGrid, shiftMonth, type Day, type Month } from './dates.js';

const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' });
const fullDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' });
const narrowWeekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'narrow' });
/** A week from Sunday (1 Nov 2026 is a Sunday), for the weekday letters over the grid. */
const WEEKDAY_LETTERS = Array.from({ length: 7 }, (_, index) =>
  narrowWeekday.format(new Date(2026, 10, 1 + index)),
);

function sameDay(a: Day | null, b: Day): boolean {
  return a !== null && a.year === b.year && a.month === b.month && a.day === b.day;
}

function capitalised(text: string): string {
  return text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1);
}

export function DatePicker({
  label,
  iso,
  onPick,
  ref,
  style,
}: {
  /** What is being picked ("Escolher a entrega desejada"). */
  label: string;
  iso: string | null;
  onPick: (iso: string | null) => void;
  /** The picker is fixed to the screen beside its button (useScreenPlacement.ts). */
  ref?: Ref<HTMLDivElement>;
  style?: CSSProperties;
}) {
  const { t } = useTranslation();
  const picked = iso === null ? null : localDay(iso);
  const today = localDay(new Date().toISOString());
  const [shown, setShown] = useState<Month>(picked ?? today);

  return (
    <div className="date-picker" role="dialog" aria-label={label} ref={ref} style={style}>
      <div className="date-picker__head">
        <button
          type="button"
          className="date-picker__step"
          aria-label={t('datePicker.previousMonth')}
          onClick={() => setShown(shiftMonth(shown, -1))}
        >
          <ChevronLeft />
        </button>
        <span className="date-picker__month" aria-live="polite">
          {capitalised(monthName.format(new Date(shown.year, shown.month, 1)))}
        </span>
        <button
          type="button"
          className="date-picker__step"
          aria-label={t('datePicker.nextMonth')}
          onClick={() => setShown(shiftMonth(shown, 1))}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="date-picker__grid" role="grid">
        <div className="date-picker__week" role="row">
          {WEEKDAY_LETTERS.map((letter, index) => (
            <span key={index} className="date-picker__weekday" role="columnheader">
              {letter}
            </span>
          ))}
        </div>
        {monthGrid(shown).map((week, weekIndex) => (
          <div key={weekIndex} className="date-picker__week" role="row">
            {week.map((day, dayIndex) => (
              <span key={dayIndex} role="gridcell">
                {day !== null && (
                  <DayButton
                    day={{ ...shown, day }}
                    isPicked={sameDay(picked, { ...shown, day })}
                    isToday={sameDay(today, { ...shown, day })}
                    onPick={onPick}
                  />
                )}
              </span>
            ))}
          </div>
        ))}
      </div>
      {iso !== null && (
        <button
          type="button"
          className="link-button date-picker__clear"
          onClick={() => onPick(null)}
        >
          {t('datePicker.clear')}
        </button>
      )}
    </div>
  );
}

function DayButton({
  day,
  isPicked,
  isToday,
  onPick,
}: {
  day: Day;
  isPicked: boolean;
  isToday: boolean;
  onPick: (iso: string) => void;
}) {
  return (
    <button
      type="button"
      className="date-picker__day"
      aria-label={fullDate.format(new Date(day.year, day.month, day.day))}
      aria-pressed={isPicked}
      aria-current={isToday ? 'date' : undefined}
      autoFocus={isPicked}
      onClick={() => onPick(isoFromDay(day))}
    >
      {day.day}
    </button>
  );
}
