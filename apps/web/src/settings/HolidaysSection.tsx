// Feriados: the company's calendar in Configurações › Feriados (with the state and city lookup),
// and, in a person's editor, Feriados individuais: the holidays only that person has (their days
// off show on the small calendar beside, PersonCalendar.tsx; owner, 2026-12-03).
import { createHolidayBody, type HolidayResponse } from '@rr/shared';
import { useQuery, type QueryFilters } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { holidaysQuery, keys } from '../queries.js';
import { AddForm, RowEditor } from './SettingsForms.js';
import { TabState } from './TabState.js';
import { useListSave, saveErrorText } from './useListSave.js';
import { formatDay } from './workSchedule.js';
import { HolidayCalendar } from './HolidayCalendar.js';
import { Toggle } from '../components/Toggle.js';

const REFRESH: readonly QueryFilters[] = [
  keys.holidays,
  keys.workSchedules,
  keys.timeEntries,
  keys.myTimer,
  keys.projectPages,
].map((queryKey) => ({ queryKey }));
type Draft = { name: string; holidayOn: string; isAnnual: boolean };
const EMPTY: Draft = { name: '', holidayOn: '', isAnnual: false };
const valid = (draft: Draft) => createHolidayBody.safeParse(draft).success;

export function HolidaysSection({ userId, mayEdit }: { userId?: string; mayEdit: boolean }) {
  if (userId) return <PersonHolidays userId={userId} mayEdit={mayEdit} />;
  return <CompanyHolidays mayEdit={mayEdit} />;
}

/** One person's: the holidays only they have (their calendar is in the editor's side column). */
function PersonHolidays({ userId, mayEdit }: { userId: string; mayEdit: boolean }) {
  const { t } = useTranslation();
  const calendar = useQuery(holidaysQuery(userId));
  if (!calendar.data) return <TabState error={calendar.error} />;
  const ownHolidays = calendar.data.items.filter((holiday) => holiday.userId === userId);

  return (
    <section className="holidays" aria-label={t('settings.holidays.personal')}>
      <div className="time-off__header">
        <h3>{t('settings.holidays.personal')}</h3>
        {mayEdit && <NewHoliday userId={userId} />}
      </div>
      <p className="muted">{t('settings.holidays.personalHint')}</p>
      {ownHolidays.length === 0 && <p className="muted">{t('settings.holidays.empty')}</p>}
      {ownHolidays.length > 0 && (
        <ul className="time-off__list">
          {ownHolidays.map((holiday) => (
            <HolidayRow key={holiday.id} holiday={holiday} mayEdit={mayEdit} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** The company's: the calendar with the state and city lookup, and every holiday saved. */
function CompanyHolidays({ mayEdit }: { mayEdit: boolean }) {
  const { t } = useTranslation();
  const calendar = useQuery(holidaysQuery());
  if (!calendar.data) return <TabState error={calendar.error} />;
  return (
    <section className="holidays" aria-label={t('settings.holidays.title')}>
      <div className="time-off__header settings-section__header">
        <h3>{t('settings.holidays.title')}</h3>
        {mayEdit && <NewHoliday userId={undefined} />}
      </div>
      <p className="muted">{t('settings.holidays.hint')}</p>
      <HolidayCalendar holidays={calendar.data.items} mayEdit={mayEdit} />
      <h4>{t('settings.holidays.registered')}</h4>
      {calendar.data.items.length === 0 && <p>{t('settings.holidays.empty')}</p>}
      <ul className="time-off__list">
        {calendar.data.items.map((holiday) => (
          <HolidayRow
            key={holiday.id}
            holiday={holiday}
            mayEdit={mayEdit && holiday.userId === null}
          />
        ))}
      </ul>
    </section>
  );
}

function NewHoliday({ userId }: { userId: string | undefined }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(EMPTY);
  const save = useListSave(
    () => api.addHoliday({ ...draft, ...(userId ? { userId } : {}) }),
    REFRESH,
  );
  return (
    <AddForm
      title={t('settings.holidays.new')}
      openLabel={t('settings.holidays.add')}
      canSave={valid(draft)}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={(close) => save.mutate(undefined, { onSuccess: close })}
      onClose={() => {
        setDraft(EMPTY);
        save.reset();
      }}
    >
      <HolidayFields draft={draft} onChange={setDraft} />
    </AddForm>
  );
}

function HolidayRow({ holiday, mayEdit }: { holiday: HolidayResponse; mayEdit: boolean }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const remove = useListSave(() => api.removeHoliday(holiday.id), REFRESH);
  if (editing)
    return (
      <li className="time-off__row">
        <HolidayEditor holiday={holiday} onDone={() => setEditing(false)} />
      </li>
    );
  return (
    <li className="time-off__row">
      <span>{formatDay(holiday.holidayOn)}</span>
      <strong>{holiday.name}</strong>
      <span className="muted">
        {t(holiday.userId ? 'settings.holidays.individual' : 'settings.holidays.shared')}
        {holiday.isAnnual ? ` · ${t('settings.holidays.annual')}` : ''}
      </span>
      {mayEdit && (
        <span className="time-off__actions">
          <button
            type="button"
            className="button button--outline"
            aria-label={t('settings.editOf', { name: holiday.name })}
            onClick={() => setEditing(true)}
          >
            {t('settings.edit')}
          </button>
          <button
            type="button"
            className="button button--ghost"
            aria-label={t('settings.holidays.removeOf', { name: holiday.name })}
            disabled={remove.isPending}
            onClick={() => remove.mutate(undefined)}
          >
            {t('settings.users.timeOff.remove')}
          </button>
        </span>
      )}
      {remove.error && (
        <p role="alert" className="error-text">
          {saveErrorText(t, remove.error)}
        </p>
      )}
    </li>
  );
}

function HolidayEditor({ holiday, onDone }: { holiday: HolidayResponse; onDone: () => void }) {
  const [draft, setDraft] = useState<Draft>({
    name: holiday.name,
    holidayOn: holiday.holidayOn,
    isAnnual: holiday.isAnnual,
  });
  const save = useListSave(() => api.updateHoliday(holiday.id, draft), REFRESH);
  return (
    <RowEditor
      name={holiday.name}
      canSave={valid(draft)}
      isSaving={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate(undefined, { onSuccess: onDone })}
      onCancel={onDone}
    >
      <HolidayFields draft={draft} onChange={setDraft} />
    </RowEditor>
  );
}

function HolidayFields({ draft, onChange }: { draft: Draft; onChange: (value: Draft) => void }) {
  const { t } = useTranslation();
  return (
    <div className="time-off__fields">
      <label className="stacked-field">
        <span>{t('settings.holidays.name')}</span>
        <input
          className="input"
          maxLength={200}
          value={draft.name}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
        />
      </label>
      <label className="stacked-field">
        <span>{t('settings.holidays.date')}</span>
        <input
          type="date"
          className="input"
          value={draft.holidayOn}
          onChange={(e) => onChange({ ...draft, holidayOn: e.target.value })}
        />
      </label>
      <Toggle checked={draft.isAnnual} onChange={(isAnnual) => onChange({ ...draft, isAnnual })}>
        {t('settings.holidays.repeat')}
      </Toggle>
    </div>
  );
}
