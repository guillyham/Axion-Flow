// Calendar previews never alter counted hours until the reviewed selection is saved through a command.
// The month and the year are searchable selects (SelectField.tsx, owner rule 2026-12-08).
import type { HolidayResponse, HolidayLookupQuery } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import { shiftMonth, type Month } from '../task/dates.js';
import { HolidayLocationSearch, type HolidayPlace } from './HolidayLocationSearch.js';
import { CalendarSelection } from './HolidayCalendarSelection.js';
import './holiday-calendar.css';

const monthName = (year: number, month: number) =>
  new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(new Date(year, month, 1));

/** The twelve months of `year`, by name; a choice's value is the month's index (0 is janeiro). */
function monthChoices(year: number): SelectChoice[] {
  return Array.from({ length: 12 }, (_, index) => ({
    value: String(index),
    label: monthName(year, index),
  }));
}

/** The years the calendar reaches, 2000 to 2100, as the server looks holidays up for them. */
const YEAR_CHOICES: SelectChoice[] = Array.from({ length: 101 }, (_, index) => ({
  value: String(2000 + index),
  label: String(2000 + index),
}));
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
          <div className="holiday-calendar__month">
            <SelectField
              label={t('settings.holidays.month')}
              value={String(month.month)}
              choices={monthChoices(month.year)}
              onChange={(chosen) => setMonth({ ...month, month: Number(chosen) })}
            />
          </div>
          <div className="holiday-calendar__year">
            <SelectField
              label={t('settings.holidays.year')}
              value={String(month.year)}
              choices={YEAR_CHOICES}
              onChange={(chosen) => setMonth({ ...month, year: Number(chosen) })}
            />
          </div>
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
