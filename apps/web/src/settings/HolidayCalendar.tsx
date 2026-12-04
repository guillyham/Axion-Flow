// Calendar previews never alter counted hours until the reviewed selection is saved through a command.
import type { HolidayResponse, HolidayLookupQuery } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { shiftMonth, type Month } from '../task/dates.js';
import { HolidayLocationSearch, type HolidayPlace } from './HolidayLocationSearch.js';
import { CalendarSelection } from './HolidayCalendarSelection.js';
import './holiday-calendar.css';

const monthName = (year: number, month: number) =>
  new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(new Date(year, month, 1));
export function HolidayCalendar({
  holidays,
  userId,
  mayEdit,
}: {
  holidays: HolidayResponse[];
  userId?: string;
  mayEdit: boolean;
}) {
  const today = new Date();
  const [month, setMonth] = useState<Month>({ year: today.getFullYear(), month: today.getMonth() });
  const [place, setPlace] = useState<HolidayPlace>({ state: '' });
  const { t } = useTranslation();
  const query: HolidayLookupQuery = {
    year: month.year,
    ...(place.state ? { state: place.state as NonNullable<HolidayLookupQuery['state']> } : {}),
    ...(place.city ? { cityId: place.city.id } : {}),
  };
  const lookup = useQuery({
    queryKey: ['holiday-lookup', query],
    queryFn: () => api.lookupHolidays(query),
    enabled: mayEdit,
    staleTime: 60 * 60 * 1000,
    retry: false,
  });
  return (
    <div className="holiday-calendar">
      <div className="holiday-calendar__toolbar">
        {mayEdit && <HolidayLocationSearch value={place} onChange={setPlace} />}
        <div className="holiday-calendar__navigation">
          <button
            type="button"
            className="button button--outline"
            aria-label={t('settings.holidays.previousMonth')}
            disabled={month.year === 2000 && month.month === 0}
            onClick={() => setMonth(shiftMonth(month, -1))}
          >
            ‹
          </button>
          <label>
            <span className="visually-hidden">{t('settings.holidays.month')}</span>
            <select
              className="input"
              value={month.month}
              onChange={(event) => setMonth({ ...month, month: Number(event.target.value) })}
            >
              {Array.from({ length: 12 }, (_, index) => (
                <option key={index} value={index}>
                  {monthName(month.year, index)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="visually-hidden">{t('settings.holidays.year')}</span>
            <select
              className="input"
              value={month.year}
              onChange={(event) => setMonth({ ...month, year: Number(event.target.value) })}
            >
              {Array.from({ length: 101 }, (_, index) => (
                <option key={index} value={2000 + index}>
                  {2000 + index}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button button--outline"
            aria-label={t('settings.holidays.nextMonth')}
            disabled={month.year === 2100 && month.month === 11}
            onClick={() => setMonth(shiftMonth(month, 1))}
          >
            ›
          </button>
        </div>
      </div>
      {mayEdit && lookup.isFetching && (
        <p role="status" className="muted">
          {t('settings.holidays.searching')}
        </p>
      )}
      {mayEdit && lookup.error && (
        <p role="alert" className="error-text">
          {t('settings.holidays.lookupError')}{' '}
          <button
            type="button"
            className="button button--ghost"
            onClick={() => void lookup.refetch()}
          >
            {t('settings.holidays.retry')}
          </button>
        </p>
      )}
      <CalendarSelection
        key={JSON.stringify(query)}
        month={month}
        holidays={holidays}
        data={lookup.data}
        userId={userId}
        mayEdit={mayEdit}
        citySelected={!!place.city}
      />
    </div>
  );
}
