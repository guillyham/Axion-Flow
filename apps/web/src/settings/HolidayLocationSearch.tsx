// Debounced official municipality search, scoped to the selected state; free text never selects a city.
import { BRAZIL_STATES, type HolidayLocation } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';

export type HolidayPlace = { state: string; city?: HolidayLocation };
export function HolidayLocationSearch({
  value,
  onChange,
}: {
  value: HolidayPlace;
  onChange: (place: HolidayPlace) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const listId = useId();
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const results = useQuery({
    queryKey: ['holiday-locations', value.state, debounced],
    queryFn: () => api.holidayLocations(value.state, debounced),
    enabled: !!value.state && debounced.length >= 2 && !value.city,
    staleTime: 6 * 60 * 60 * 1000,
    retry: false,
  });
  const searching = !!value.state && search.trim().length >= 2 && !value.city;
  return (
    <div className="holiday-location">
      <label className="stacked-field">
        <span>{t('settings.holidays.state')}</span>
        <select
          className="input"
          value={value.state}
          onChange={(event) => {
            setSearch('');
            setDebounced('');
            onChange({ state: event.target.value });
          }}
        >
          <option value="">{t('settings.holidays.nationalOnly')}</option>
          {BRAZIL_STATES.map((state) => (
            <option key={state} value={state}>
              {state}
            </option>
          ))}
        </select>
      </label>
      <div className="holiday-location__city">
        <label className="stacked-field">
          <span>{t('settings.holidays.city')}</span>
          <input
            className="input"
            type="search"
            maxLength={100}
            role="combobox"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded={searching}
            disabled={!value.state}
            placeholder={t('settings.holidays.searchCity')}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              onChange({ state: value.state });
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setSearch(value.city?.name ?? '');
                setDebounced('');
              }
            }}
          />
        </label>
        {searching && (
          <div
            className="holiday-location__results"
            id={listId}
            role="listbox"
            aria-label={t('settings.holidays.city')}
          >
            {results.isFetching || debounced !== search.trim() ? (
              <p role="status">{t('settings.holidays.searching')}</p>
            ) : results.error ? (
              <p role="alert">{t('settings.holidays.lookupError')}</p>
            ) : results.data?.items.length ? (
              results.data.items.map((city) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  key={city.id}
                  onClick={() => {
                    setSearch(city.name);
                    onChange({ state: value.state, city });
                  }}
                >
                  {city.name} · {value.state}
                </button>
              ))
            ) : (
              <p>{t('settings.holidays.noCities')}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
