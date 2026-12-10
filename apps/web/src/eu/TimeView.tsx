// The Tempo sub-tab of the Eu screen (eu-time.html, spec §24): the week against the daily goal,
// one column per day with its Ajustar button (what the person may change: dayChanges.ts), and the
// records of the day picked. The week ends today until the person goes back; the next-week arrow
// stops at today. All of it reads eu/timeData.ts; "Ajustar" opens the AdjustDialog for that day.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from '../components/icons.js';
import { AdjustDialog } from './AdjustDialog.js';
import { useDayChanges } from './dayChanges.js';
import { DayRecords } from './DayRecords.js';
import { formatMinutesAsHours } from '../time/durationText.js';
import { useTimeWeek, type TimeDay } from './timeData.js';
import { WeekDay } from './WeekDay.js';
import { shiftDate, weekDates, weekRange } from './week.js';

export function TimeView({ today }: { today: string }) {
  const { t } = useTranslation();
  const [lastDate, setLastDate] = useState(today);
  const [selected, setSelected] = useState(today);
  const [adjusting, setAdjusting] = useState<string | null>(null);
  const changes = useDayChanges();
  const week = useTimeWeek(lastDate);
  const goal = week.dailyGoalMinutes;
  const dayOf = (date: string): TimeDay | undefined => week.days.find((day) => day.date === date);
  const weekMinutes = week.days.reduce((sum, day) => sum + day.workedMinutes, 0);
  const weekExpected = week.days.reduce((sum, day) => sum + (day.expectedMinutes ?? 0), 0);
  const hasSchedule = goal !== null || week.days.some((day) => day.expectedMinutes !== null);
  let dailyGoalText = '—';
  if (hasSchedule)
    dailyGoalText = goal === null ? t('eu.time.bySchedule') : formatMinutesAsHours(goal);
  const biggestDay = Math.max(0, ...week.days.map((day) => day.workedMinutes));

  const moveWeek = (days: number) => {
    const next = shiftDate(lastDate, days);
    setLastDate(next);
    setSelected(next);
  };

  return (
    <div className="eu-time">
      <section aria-label={t('eu.time.week')} className="eu-week">
        <div className="eu-week__head">
          <button
            type="button"
            className="eu-week__arrow"
            aria-label={t('eu.time.previous')}
            onClick={() => moveWeek(-7)}
          >
            <ChevronLeft />
          </button>
          <h2 className="eu-week__range">{weekRange(lastDate)}</h2>
          <button
            type="button"
            className="eu-week__arrow"
            aria-label={t('eu.time.next')}
            disabled={lastDate >= today}
            onClick={() => moveWeek(7)}
          >
            <ChevronRight />
          </button>
          <span className="eu-week__goal">
            {t('eu.time.goal')} <strong>{dailyGoalText}</strong> · {t('eu.time.goalBy')}
          </span>
          <span className="eu-week__totals">
            <span className="eu-week__total-label">{t('eu.time.inWeek')}</span>
            <span className="eu-week__total">{formatMinutesAsHours(weekMinutes)}</span>
            <span className="eu-week__total-label">
              {t('eu.time.of', { hours: hasSchedule ? formatMinutesAsHours(weekExpected) : '—' })}
            </span>
          </span>
        </div>
        <div className="eu-week__days">
          {weekDates(lastDate).map((date) => (
            <WeekDay
              key={date}
              date={date}
              day={dayOf(date)}
              goal={dayOf(date)?.expectedMinutes ?? null}
              biggestDay={biggestDay}
              isToday={date === today}
              isSelected={date === selected}
              changes={changes}
              onPick={() => setSelected(date)}
              onAdjust={() => {
                setSelected(date);
                setAdjusting(date);
              }}
            />
          ))}
        </div>
      </section>
      <DayRecords
        date={selected}
        day={dayOf(selected)}
        goal={dayOf(selected)?.expectedMinutes ?? null}
        changes={changes}
        onAdjust={() => setAdjusting(selected)}
      />
      {adjusting !== null && changes.length > 0 && (
        <AdjustDialog
          date={adjusting}
          day={dayOf(adjusting)}
          goal={dayOf(adjusting)?.expectedMinutes ?? null}
          changes={changes}
          onClose={() => setAdjusting(null)}
        />
      )}
    </div>
  );
}
