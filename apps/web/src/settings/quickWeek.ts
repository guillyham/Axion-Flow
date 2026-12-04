// Jornada as one line (owner choice U3, 2026-12-03): most people work the same shift on the days
// they work, so the person dialog shows the week as day buttons plus one Turno and one Almoço,
// and only a week that differs day by day needs the full table (WorkScheduleFields.tsx). This
// reads a week as such a line when it is one, and turns a line back into the seven days the
// server saves. A day's hours are its shift minus lunch here, which is what people mean by
// "8 to 5 with an hour for lunch"; the table still allows hours that differ from the shift.
import { weekdays, workDayProblems, type Weekday, type WorkDayProblem } from '@rr/shared';
import { hoursText, minutesFromHoursText, type WorkDayDraft } from './workSchedule.js';

/** The working days and the shift and lunch they share; '' is an empty time. */
export type QuickWeek = {
  days: Weekday[];
  startsAt: string;
  endsAt: string;
  lunchStartsAt: string;
  lunchEndsAt: string;
};

type Times = Omit<QuickWeek, 'days'>;

const NO_TIMES: Times = { startsAt: '', endsAt: '', lunchStartsAt: '', lunchEndsAt: '' };

/** `08:30` → 510. */
function clockMinutes(time: string): number {
  const [hours, minutes] = time.split(':');
  return Number(hours) * 60 + Number(minutes);
}

function timesOf(draft: WorkDayDraft): Times {
  return {
    startsAt: draft.startsAt,
    endsAt: draft.endsAt,
    lunchStartsAt: draft.lunchStartsAt,
    lunchEndsAt: draft.lunchEndsAt,
  };
}

const sameTimes = (a: Times, b: Times) =>
  a.startsAt === b.startsAt &&
  a.endsAt === b.endsAt &&
  a.lunchStartsAt === b.lunchStartsAt &&
  a.lunchEndsAt === b.lunchEndsAt;

/** A day's minutes: the shift minus lunch; null while the shift is not filled in. */
export function quickDayMinutes(times: Times): number | null {
  if (times.startsAt === '' || times.endsAt === '') return null;
  const shift = clockMinutes(times.endsAt) - clockMinutes(times.startsAt);
  const hasLunch = times.lunchStartsAt !== '' && times.lunchEndsAt !== '';
  const lunch = hasLunch ? clockMinutes(times.lunchEndsAt) - clockMinutes(times.lunchStartsAt) : 0;
  return shift - lunch;
}

/**
 * The week as one line, or null when it is not one: every working day has the same shift and
 * lunch, its hours are that shift minus lunch, and the days off have no times.
 */
export function quickWeekOf(drafts: readonly WorkDayDraft[]): QuickWeek | null {
  const working: WorkDayDraft[] = [];
  for (const draft of drafts) {
    const minutes = minutesFromHoursText(draft.hours);
    if (minutes === null) return null;
    if (minutes > 0) {
      working.push(draft);
      continue;
    }
    if (!sameTimes(timesOf(draft), NO_TIMES)) return null;
  }

  const first = working[0];
  if (first === undefined) return { days: [], ...NO_TIMES };
  const times = timesOf(first);
  const dayMinutes = quickDayMinutes(times);
  if (dayMinutes === null) return null;
  for (const draft of working) {
    if (!sameTimes(timesOf(draft), times)) return null;
    if (minutesFromHoursText(draft.hours) !== dayMinutes) return null;
  }
  return { days: working.map((draft) => draft.weekday), ...times };
}

/** The seven days of a one-line week, Monday first; days not chosen are days off. */
export function draftsFromQuickWeek(quick: QuickWeek): WorkDayDraft[] {
  const dayMinutes = quickDayMinutes(quick);
  const hours = dayMinutes !== null && dayMinutes > 0 ? hoursText(dayMinutes) : '';
  return weekdays.map((weekday) => {
    if (!quick.days.includes(weekday)) return { weekday, hours: '0', ...NO_TIMES };
    return {
      weekday,
      hours,
      startsAt: quick.startsAt,
      endsAt: quick.endsAt,
      lunchStartsAt: quick.lunchStartsAt,
      lunchEndsAt: quick.lunchEndsAt,
    };
  });
}

/**
 * What is wrong with the line, by the rules of a single day (`workDayProblems`); and a working
 * day needs a shift here, since its hours come from it.
 */
export function quickWeekProblems(quick: QuickWeek): WorkDayProblem[] {
  if (quick.days.length === 0) return [];
  if (quick.startsAt === '' && quick.endsAt === '') return ['shift_incomplete'];
  const orNull = (time: string) => (time === '' ? null : time);
  return workDayProblems({
    weekday: quick.days[0]!,
    workMinutes: 0,
    startsAt: orNull(quick.startsAt),
    endsAt: orNull(quick.endsAt),
    lunchStartsAt: orNull(quick.lunchStartsAt),
    lunchEndsAt: orNull(quick.lunchEndsAt),
  });
}
