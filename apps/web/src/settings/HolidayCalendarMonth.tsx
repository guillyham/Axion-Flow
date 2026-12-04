// Accessible month grid: saved dates are solid, lookup suggestions use a dashed outline.
import { isHolidayOn, type HolidayCandidate, type HolidayResponse } from '@rr/shared';
import { monthGrid, type Month } from '../task/dates.js';
const monthName = (year: number, month: number) =>
  new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(new Date(year, month, 1));
const dayValue = (month: Month, day: number) =>
  `${month.year}-${String(month.month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
export function CalendarMonth({
  month,
  holidays,
  candidates,
  selectedDay,
  onSelectDay,
}: {
  month: Month;
  holidays: HolidayResponse[];
  candidates: HolidayCandidate[];
  selectedDay: string | undefined;
  onSelectDay: (day: string | undefined) => void;
}) {
  return (
    <div
      className="holiday-calendar__grid"
      role="table"
      aria-label={`${monthName(month.year, month.month)} ${month.year}`}
    >
      <div role="row" className="holiday-calendar__week">
        {Array.from({ length: 7 }, (_, day) => (
          <span role="columnheader" key={day}>
            {new Intl.DateTimeFormat('pt-BR', { weekday: 'short' })
              .format(new Date(2026, 10, 1 + day))
              .replace('.', '')}
          </span>
        ))}
      </div>
      {monthGrid(month).map((week, index) => (
        <div role="row" key={index} className="holiday-calendar__week">
          {week.map((day, index) => {
            if (!day) return <div role="cell" key={index} />;
            const date = dayValue(month, day);
            const saved = holidays.filter((item) => isHolidayOn([item], date));
            const candidate = candidates.find((item) => item.holidayOn === date);
            const label = saved[0]?.name ?? candidate?.name;
            return (
              <div role="cell" key={index}>
                <button
                  type="button"
                  className={`holiday-calendar__day${saved.length ? ' is-saved' : candidate ? ' is-preview' : ''}`}
                  aria-label={`${date.split('-').reverse().join('/')} ${label ?? ''}`}
                  aria-pressed={selectedDay === date}
                  onClick={() => onSelectDay(selectedDay === date ? undefined : date)}
                >
                  <span>{day}</span>
                  {label && <small>{label}</small>}
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
