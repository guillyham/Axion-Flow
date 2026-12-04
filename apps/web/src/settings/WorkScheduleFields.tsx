// Jornada, in a person's editor (Configurações › Usuários, user request 2026-11-29): a row per
// weekday with its Carga horária (hours, 0 on a day off), Turno and Intervalo de almoço. What is
// wrong with a day shows under it in pt-BR as it is typed (workSchedule.ts); the person's Salvar
// saves the week with the rest of the person.
import type { Weekday } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { readWeek, weekMinutes, hoursText, type WorkDayDraft } from './workSchedule.js';

type TimeField = 'startsAt' | 'endsAt' | 'lunchStartsAt' | 'lunchEndsAt';

export function WorkScheduleFields({
  personName,
  drafts,
  isDefault,
  disabled,
  onChange,
}: {
  personName: string;
  drafts: readonly WorkDayDraft[];
  /** Never set: the default week is shown, and says so. */
  isDefault: boolean;
  disabled: boolean;
  onChange: (drafts: WorkDayDraft[]) => void;
}) {
  const { t } = useTranslation();
  const { days, problems } = readWeek(drafts);
  const change = (index: number, fields: Partial<WorkDayDraft>) =>
    onChange(drafts.map((draft, at) => (at === index ? { ...draft, ...fields } : draft)));

  return (
    <fieldset
      className="work-schedule"
      aria-label={t('settings.users.schedule.of', { name: personName })}
      disabled={disabled}
    >
      <legend className="work-schedule__title">{t('settings.users.schedule.title')}</legend>
      {isDefault && <p className="work-schedule__note">{t('settings.users.schedule.isDefault')}</p>}
      <table className="work-schedule__table">
        <thead>
          <tr>
            <th scope="col">{t('settings.users.schedule.day')}</th>
            <th scope="col" title={t('settings.users.schedule.hoursHint')}>
              {t('settings.users.schedule.hours')}
            </th>
            <th scope="col">{t('settings.users.schedule.shift')}</th>
            <th scope="col">{t('settings.users.schedule.lunch')}</th>
          </tr>
        </thead>
        <tbody>
          {drafts.map((draft, index) => (
            <WorkDayRow
              key={draft.weekday}
              draft={draft}
              problems={problems[index] ?? []}
              onChange={(fields) => change(index, fields)}
            />
          ))}
        </tbody>
      </table>
      {days !== null && (
        <p className="work-schedule__total">
          {t('settings.users.schedule.weekTotal', { hours: hoursText(weekMinutes(days)) })}
        </p>
      )}
    </fieldset>
  );
}

function WorkDayRow({
  draft,
  problems,
  onChange,
}: {
  draft: WorkDayDraft;
  problems: readonly string[];
  onChange: (fields: Partial<WorkDayDraft>) => void;
}) {
  const { t } = useTranslation();
  const day = weekdayName(t, draft.weekday);
  const dayLower = day.toLocaleLowerCase('pt-BR');
  const isDayOff = draft.hours.trim() === '0' || draft.hours.trim() === '';
  const timeBox = (field: TimeField, labelKey: string) => (
    <input
      type="time"
      className="input work-schedule__time"
      aria-label={t(labelKey, { day: dayLower })}
      value={draft[field]}
      onChange={(event) => onChange({ [field]: event.target.value })}
    />
  );

  return (
    <>
      <tr className="work-schedule__day" data-day-off={isDayOff || undefined}>
        <th scope="row">{day}</th>
        <td>
          <span className="work-schedule__hours">
            <input
              className="input work-schedule__hours-input"
              inputMode="decimal"
              aria-label={t('settings.users.schedule.hoursOf', { day: dayLower })}
              aria-invalid={problems.includes('hours_invalid') || undefined}
              title={t('settings.users.schedule.hoursHint')}
              value={draft.hours}
              onChange={(event) => onChange({ hours: event.target.value })}
            />
            {t('settings.users.schedule.hoursUnit')}
          </span>
        </td>
        <td>
          <span className="work-schedule__range">
            {timeBox('startsAt', 'settings.users.schedule.shiftStartOf')}
            {t('settings.users.schedule.until')}
            {timeBox('endsAt', 'settings.users.schedule.shiftEndOf')}
          </span>
        </td>
        <td>
          <span className="work-schedule__range">
            {timeBox('lunchStartsAt', 'settings.users.schedule.lunchStartOf')}
            {t('settings.users.schedule.until')}
            {timeBox('lunchEndsAt', 'settings.users.schedule.lunchEndOf')}
          </span>
        </td>
      </tr>
      {problems.length > 0 && (
        <tr className="work-schedule__problems">
          <td colSpan={4} className="error-text" role="alert">
            {day}:{' '}
            {problems.map((problem) => t(`settings.users.schedule.problems.${problem}`)).join(' ')}
          </td>
        </tr>
      )}
    </>
  );
}

function weekdayName(t: (key: string) => string, weekday: Weekday): string {
  return t(`settings.users.schedule.weekdays.${weekday}`);
}
