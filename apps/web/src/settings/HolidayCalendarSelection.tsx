// Month/day browsing and a reviewed year selection share one import state.
import {
  isHolidayOn,
  type HolidayCandidate,
  type HolidayResponse,
  type HolidayLookupResponse,
} from '@rr/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { keys } from '../queries.js';
import { type Month } from '../task/dates.js';
import { saveErrorText, useListSave } from './useListSave.js';
import { CalendarMonth } from './HolidayCalendarMonth.js';
const prettyDay = (day: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' }).format(
    new Date(`${day}T12:00:00`),
  );

export function CalendarSelection({
  month,
  holidays,
  data,
  userId,
  mayEdit,
  citySelected,
}: {
  month: Month;
  holidays: HolidayResponse[];
  data: HolidayLookupResponse | undefined;
  userId: string | undefined;
  mayEdit: boolean;
  citySelected: boolean;
}) {
  const { t } = useTranslation();
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [selectedDay, setSelectedDay] = useState<string>();
  useEffect(() => setSelectedDay(undefined), [month.year, month.month]);
  const [result, setResult] = useState<{ added: number; skipped: number }>();
  const candidates = data?.items ?? [];
  const unsaved = candidates.filter((item) => !isHolidayOn(holidays, item.holidayOn));
  const selected = unsaved.filter((item) => choices[item.holidayOn] ?? item.kind !== 'optional');
  const save = useListSave(
    () =>
      api.importHolidays({
        ...(userId ? { userId } : {}),
        items: selected.map(({ name, holidayOn }) => ({ name, holidayOn })),
      }),
    [
      keys.holidays,
      keys.workSchedules,
      keys.capacity,
      keys.teamOverview,
      keys.timeEntries,
      keys.myTimer,
      keys.projectPages,
    ].map((queryKey) => ({ queryKey })),
  );
  const prefix = `${month.year}-${String(month.month + 1).padStart(2, '0')}`;
  const agenda = candidates.filter((item) =>
    selectedDay ? item.holidayOn === selectedDay : item.holidayOn.startsWith(prefix),
  );
  const savedAgenda = holidays.filter((item) =>
    selectedDay
      ? isHolidayOn([item], selectedDay)
      : item.isAnnual
        ? item.holidayOn.slice(5, 7) === prefix.slice(5)
        : item.holidayOn.startsWith(prefix),
  );
  const toggle = (item: HolidayCandidate) => {
    setResult(undefined);
    setChoices({
      ...choices,
      [item.holidayOn]: !(choices[item.holidayOn] ?? item.kind !== 'optional'),
    });
  };
  return (
    <>
      <div className="holiday-calendar__layout">
        <CalendarMonth
          month={month}
          holidays={holidays}
          candidates={candidates}
          selectedDay={selectedDay}
          onSelectDay={setSelectedDay}
        />
        <aside className="holiday-calendar__agenda" aria-label={t('settings.holidays.agenda')}>
          <div className="holiday-calendar__agenda-heading">
            <h4>{selectedDay ? prettyDay(selectedDay) : t('settings.holidays.thisMonth')}</h4>
            {selectedDay && (
              <button
                type="button"
                className="button button--ghost"
                onClick={() => setSelectedDay(undefined)}
              >
                {t('settings.holidays.wholeMonth')}
              </button>
            )}
          </div>
          {savedAgenda.map((item) => (
            <div className="holiday-calendar__event is-saved" key={item.id}>
              <strong>{item.name}</strong>
              <small>
                {t('settings.holidays.saved')} ·{' '}
                {prettyDay(
                  item.isAnnual ? `${month.year}${item.holidayOn.slice(4)}` : item.holidayOn,
                )}
              </small>
            </div>
          ))}
          {agenda
            .filter((item) => !isHolidayOn(holidays, item.holidayOn))
            .map((item) => (
              <label className="holiday-calendar__event" key={item.holidayOn}>
                <input
                  type="checkbox"
                  checked={choices[item.holidayOn] ?? item.kind !== 'optional'}
                  onChange={() => toggle(item)}
                />
                <span>
                  <strong>{item.name}</strong>
                  <small>
                    {prettyDay(item.holidayOn)} · {t(`settings.holidays.kinds.${item.kind}`)}
                  </small>
                </span>
              </label>
            ))}
          {!agenda.length && !savedAgenda.length && (
            <p className="muted">{t('settings.holidays.emptyMonth')}</p>
          )}
        </aside>
      </div>
      {mayEdit && data && (
        <div className="holiday-calendar__import">
          <details>
            <summary>{t('settings.holidays.reviewYear', { year: month.year })}</summary>
            <div className="holiday-calendar__year-list">
              {unsaved.map((item) => (
                <label key={item.holidayOn} className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={choices[item.holidayOn] ?? item.kind !== 'optional'}
                    onChange={() => toggle(item)}
                  />
                  <span>
                    {prettyDay(item.holidayOn)} · {item.name}
                    <small>{t(`settings.holidays.kinds.${item.kind}`)}</small>
                  </span>
                </label>
              ))}
            </div>
          </details>
          <p className="muted holiday-calendar__note">
            {t('settings.holidays.previewHint')}{' '}
            <a href={data.sourceUrl} target="_blank" rel="noreferrer">
              {t('settings.holidays.source')}
            </a>
          </p>
          {citySelected && !data.municipalFound && (
            <p role="status" className="muted">
              {t('settings.holidays.noMunicipal')}
            </p>
          )}
          <div className="holiday-calendar__apply">
            <span>
              {t('settings.holidays.selected', { count: selected.length, year: month.year })}
            </span>
            <button
              type="button"
              className="button"
              disabled={!selected.length || save.isPending}
              onClick={() => {
                setResult(undefined);
                save.mutate(undefined, { onSuccess: setResult });
              }}
            >
              {t('settings.holidays.apply')}
            </button>
          </div>
          {result && <p role="status">{t('settings.holidays.imported', result)}</p>}
          {save.error && (
            <p role="alert" className="error-text">
              {saveErrorText(t, save.error)}
            </p>
          )}
        </div>
      )}
    </>
  );
}
