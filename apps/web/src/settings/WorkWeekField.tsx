// Jornada in the person editor (owner choice U3, 2026-12-03): the week in one line, the working
// days as buttons and one Turno and Almoço for all of them, with what that makes a day and a
// week. "Ajustar um dia" opens the seven-day table (WorkScheduleFields.tsx) for a week that
// differs day by day; a week saved that way opens in the table, and "Mesmo horário todos os dias"
// goes back to the line while the days still agree.
import { weekdays, type Weekday } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { TabState } from './TabState.js';
import { quickDayMinutes, quickWeekOf, type QuickWeek } from './quickWeek.js';
import type { WeekDraft } from './useWeekDraft.js';
import { hoursText } from './workSchedule.js';
import { WorkScheduleFields } from './WorkScheduleFields.js';

type LineTime = 'startsAt' | 'endsAt' | 'lunchStartsAt' | 'lunchEndsAt';

export function WorkWeekField({
  personName,
  week,
  disabled,
}: {
  personName: string;
  week: WeekDraft;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  // One placeholder line where the week will be, while it comes (TabState.tsx).
  if (week.edit === null || week.drafts === null) return <TabState error={null} rows={1} />;
  if (week.edit.kind === 'line') {
    return (
      <OneLineWeek
        personName={personName}
        line={week.edit.line}
        problems={week.lineProblems}
        isDefault={week.isDefault}
        disabled={disabled}
        onChange={week.setLine}
        onAdjustOneDay={() => week.setDrafts(week.drafts ?? [])}
      />
    );
  }

  const line = quickWeekOf(week.drafts);
  return (
    <div className="work-week">
      <WorkScheduleFields
        personName={personName}
        drafts={week.drafts}
        isDefault={week.isDefault}
        disabled={disabled}
        onChange={week.setDrafts}
      />
      {line !== null && !disabled && (
        <button type="button" className="link-button" onClick={() => week.setLine(line)}>
          {t('settings.users.schedule.line.sameEveryDay')}
        </button>
      )}
    </div>
  );
}

function OneLineWeek({
  personName,
  line,
  problems,
  isDefault,
  disabled,
  onChange,
  onAdjustOneDay,
}: {
  personName: string;
  line: QuickWeek;
  problems: readonly string[];
  isDefault: boolean;
  disabled: boolean;
  onChange: (line: QuickWeek) => void;
  onAdjustOneDay: () => void;
}) {
  const { t } = useTranslation();
  const toggleDay = (weekday: Weekday) => {
    const isWorking = line.days.includes(weekday);
    const chosen = isWorking ? line.days.filter((day) => day !== weekday) : [...line.days, weekday];
    onChange({ ...line, days: weekdays.filter((day) => chosen.includes(day)) });
  };
  const timeBox = (field: LineTime) => (
    <input
      type="time"
      className="input work-schedule__time"
      aria-label={t(`settings.users.schedule.line.${field}`)}
      value={line[field]}
      onChange={(event) => onChange({ ...line, [field]: event.target.value })}
    />
  );

  return (
    <fieldset
      className="work-schedule work-week"
      aria-label={t('settings.users.schedule.of', { name: personName })}
      disabled={disabled}
    >
      {/* The title with, on its line at the right, Ajustar um dia and the week's hours (owner
          sketch, 2026-12-03). A legend cannot share a line, so the group is named by aria-label. */}
      <div className="work-week__head">
        <span className="work-schedule__title">{t('settings.users.schedule.title')}</span>
        {!disabled && (
          <button type="button" className="link-button" onClick={onAdjustOneDay}>
            {t('settings.users.schedule.line.adjustOneDay')}
          </button>
        )}
        <WeekSummary line={line} />
      </div>
      <p className="work-schedule__note">
        {isDefault
          ? t('settings.users.schedule.isDefault')
          : t('settings.users.schedule.line.hint')}
      </p>
      <div
        className="work-week__days"
        role="group"
        aria-label={t('settings.users.schedule.line.days')}
      >
        {weekdays.map((weekday) => (
          <button
            key={weekday}
            type="button"
            className="work-week__day"
            aria-pressed={line.days.includes(weekday)}
            aria-label={t(`settings.users.schedule.weekdays.${weekday}`)}
            title={t(`settings.users.schedule.weekdays.${weekday}`)}
            onClick={() => toggleDay(weekday)}
          >
            {t(`settings.users.schedule.weekdayLetters.${weekday}`)}
          </button>
        ))}
      </div>
      <div className="work-week__times">
        <span className="work-schedule__range">
          <span className="work-week__label">{t('settings.users.schedule.shift')}</span>
          {timeBox('startsAt')}
          {t('settings.users.schedule.until')}
          {timeBox('endsAt')}
        </span>
        <span className="work-schedule__range">
          <span className="work-week__label">{t('settings.users.schedule.line.lunch')}</span>
          {timeBox('lunchStartsAt')}
          {t('settings.users.schedule.until')}
          {timeBox('lunchEndsAt')}
        </span>
      </div>
      {problems.length > 0 && (
        <p className="error-text" role="alert">
          {problems.map((problem) => t(`settings.users.schedule.problems.${problem}`)).join(' ')}
        </p>
      )}
    </fieldset>
  );
}

/** "8 h por dia · 40 h por semana", once the shift says how long a day is. */
function WeekSummary({ line }: { line: QuickWeek }) {
  const { t } = useTranslation();
  const dayMinutes = quickDayMinutes(line);
  if (dayMinutes === null || dayMinutes <= 0) return null;
  return (
    <span className="work-week__summary" role="status">
      {t('settings.users.schedule.line.summary', {
        day: hoursText(dayMinutes),
        week: hoursText(dayMinutes * line.days.length),
      })}
    </span>
  );
}
