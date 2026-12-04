// A small month calendar of one person's days off, in their editor (Configurações › Usuários):
// their own holidays, their Férias e folgas, and, fainter, the company's holidays, which apply to
// everyone. Owner, 2026-12-03: the person needs a small calendar of their own days, not the
// company's holiday calendar with its state and city search (that stays in the Feriados tab).
// Read-only: days are added with "Adicionar feriado" and "Adicionar férias ou folga".
import {
  isHolidayOn,
  type HolidayResponse,
  type TimeOffResponse,
  type UserResponse,
} from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from '../components/icons.js';
import { holidaysQuery, timeOffQuery } from '../queries.js';
import { monthGrid, shiftMonth, type Month } from '../task/dates.js';
import { TabState } from './TabState.js';

type DayKind = 'personal' | 'time-off' | 'company';

/** "Dezembro de 2026": only the first letter up, as a title. */
function monthTitle({ year, month }: Month): string {
  const title = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(
    new Date(year, month, 1),
  );
  return title.charAt(0).toUpperCase() + title.slice(1);
}

const weekdayInitials = Array.from({ length: 7 }, (_, day) =>
  new Intl.DateTimeFormat('pt-BR', { weekday: 'narrow' }).format(new Date(2026, 10, 1 + day)),
);

const isoDay = ({ year, month }: Month, day: number) =>
  `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** What a day is for this person, the person's own days first; and its name, for the tooltip. */
function dayOf(
  date: string,
  holidays: readonly HolidayResponse[],
  timeOff: readonly TimeOffResponse[],
): { kind: DayKind; label: string } | null {
  const personal = holidays.find((holiday) => holiday.userId && isHolidayOn([holiday], date));
  if (personal) return { kind: 'personal', label: personal.name };
  const period = timeOff.find((item) => item.startsOn <= date && date <= item.endsOn);
  if (period) return { kind: 'time-off', label: period.note ?? '' };
  const company = holidays.find((holiday) => !holiday.userId && isHolidayOn([holiday], date));
  if (company) return { kind: 'company', label: company.name };
  return null;
}

/** The calendar as a card of the person editor's side column, with the data it needs. */
export function PersonCalendarCard({ person }: { person: UserResponse }) {
  const { t } = useTranslation();
  const holidays = useQuery(holidaysQuery(person.id));
  const timeOff = useQuery(timeOffQuery(person.id));
  const label = t('settings.users.calendar.of', { name: person.name });
  return (
    <section className="person-card" aria-label={label}>
      <h4 className="person-card__title">{t('settings.users.calendar.title')}</h4>
      {holidays.data && timeOff.data ? (
        <PersonCalendar holidays={holidays.data.items} timeOff={timeOff.data.items} />
      ) : (
        <TabState error={holidays.error ?? timeOff.error} />
      )}
    </section>
  );
}

export function PersonCalendar({
  holidays,
  timeOff,
}: {
  /** The person's holidays and the company's (`holidaysQuery(personId)`). */
  holidays: readonly HolidayResponse[];
  timeOff: readonly TimeOffResponse[];
}) {
  const { t } = useTranslation();
  const today = new Date();
  const [month, setMonth] = useState<Month>({ year: today.getFullYear(), month: today.getMonth() });

  return (
    <div className="person-calendar">
      <div className="person-calendar__head">
        <button
          type="button"
          className="icon-button"
          aria-label={t('settings.holidays.previousMonth')}
          onClick={() => setMonth(shiftMonth(month, -1))}
        >
          <ChevronLeft />
        </button>
        <span className="person-calendar__title">{monthTitle(month)}</span>
        <button
          type="button"
          className="icon-button"
          aria-label={t('settings.holidays.nextMonth')}
          onClick={() => setMonth(shiftMonth(month, 1))}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="person-calendar__grid" role="table" aria-label={monthTitle(month)}>
        <div role="row" className="person-calendar__week">
          {weekdayInitials.map((initial, index) => (
            <span role="columnheader" key={index} className="person-calendar__weekday">
              {initial}
            </span>
          ))}
        </div>
        {monthGrid(month).map((week, weekIndex) => (
          <div role="row" key={weekIndex} className="person-calendar__week">
            {week.map((day, index) => {
              if (!day) return <span role="cell" key={index} />;
              const date = isoDay(month, day);
              const marked = dayOf(date, holidays, timeOff);
              const kindName = marked ? t(`settings.users.calendar.${marked.kind}`) : '';
              const title = marked ? [kindName, marked.label].filter(Boolean).join(': ') : '';
              return (
                <span
                  role="cell"
                  key={index}
                  className="person-calendar__day"
                  data-kind={marked?.kind}
                  title={title || undefined}
                  aria-label={title ? `${day}, ${title}` : undefined}
                >
                  {day}
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <ul className="person-calendar__legend">
        {(['personal', 'time-off', 'company'] as const).map((kind) => (
          <li key={kind} data-kind={kind}>
            {t(`settings.users.calendar.${kind}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}
