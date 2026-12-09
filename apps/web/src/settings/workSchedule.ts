// The work schedule as Configurações › Usuários edits it: hours typed the way people write them
// ("8", "7,5", "7:30"), the boxes of each weekday as text, and the rules of @rr/shared
// (`workDayProblems`) turned into what is wrong with each day, so the form says it in pt-BR before
// the server would refuse it.
import {
  MINUTES_PER_DAY,
  workDayProblems,
  type Weekday,
  type WorkDay,
  type WorkDayProblem,
} from '@rr/shared';

/** One weekday as its boxes hold it: text, '' for an empty time. */
export type WorkDayDraft = {
  weekday: Weekday;
  hours: string;
  startsAt: string;
  endsAt: string;
  lunchStartsAt: string;
  lunchEndsAt: string;
};

/** A day's problem: the shared rules, or hours the form cannot read. */
export type DayProblem = WorkDayProblem | 'hours_invalid';

const HOURS_AND_MINUTES = /^(\d{1,2}):([0-5]\d)$/;
const DECIMAL_HOURS = /^\d{1,2}([.,]\d{1,2})?$/;

/** Minutes from what was typed; '' is a day off (0); null when it is no number of hours. */
export function minutesFromHoursText(text: string): number | null {
  const typed = text.trim();
  if (typed === '') return 0;
  let minutes: number | null = null;
  const clock = HOURS_AND_MINUTES.exec(typed);
  if (clock) minutes = Number(clock[1]) * 60 + Number(clock[2]);
  else if (DECIMAL_HOURS.test(typed)) minutes = Math.round(Number(typed.replace(',', '.')) * 60);
  if (minutes === null || minutes > MINUTES_PER_DAY) return null;
  return minutes;
}

/** "8" for whole hours, "7:30" otherwise, so what is shown reads back to the same minutes. */
export function hoursText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (rest === 0) return String(hours);
  return `${hours}:${String(rest).padStart(2, '0')}`;
}

export function draftsFrom(days: readonly WorkDay[]): WorkDayDraft[] {
  return days.map((day) => ({
    weekday: day.weekday,
    hours: hoursText(day.workMinutes),
    startsAt: day.startsAt ?? '',
    endsAt: day.endsAt ?? '',
    lunchStartsAt: day.lunchStartsAt ?? '',
    lunchEndsAt: day.lunchEndsAt ?? '',
  }));
}

const timeOrNull = (text: string) => (text === '' ? null : text);

/**
 * The week the boxes say, and each day's problems (in the same order). `days` is null while any
 * day has a problem, since that week cannot be saved.
 */
export function readWeek(drafts: readonly WorkDayDraft[]): {
  days: WorkDay[] | null;
  problems: DayProblem[][];
} {
  const days: WorkDay[] = [];
  const problems: DayProblem[][] = [];
  for (const draft of drafts) {
    const workMinutes = minutesFromHoursText(draft.hours);
    const day: WorkDay = {
      weekday: draft.weekday,
      workMinutes: workMinutes ?? 0,
      startsAt: timeOrNull(draft.startsAt),
      endsAt: timeOrNull(draft.endsAt),
      lunchStartsAt: timeOrNull(draft.lunchStartsAt),
      lunchEndsAt: timeOrNull(draft.lunchEndsAt),
    };
    const dayProblems: DayProblem[] = workMinutes === null ? ['hours_invalid'] : [];
    problems.push([...dayProblems, ...workDayProblems(day)]);
    days.push(day);
  }
  const hasProblems = problems.some((dayProblems) => dayProblems.length > 0);
  return { days: hasProblems ? null : days, problems };
}

export function sameWeek(a: readonly WorkDay[], b: readonly WorkDay[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function weekMinutes(days: readonly WorkDay[]): number {
  return days.reduce((total, day) => total + day.workMinutes, 0);
}

// ---------- Férias / folgas ----------

/** `2026-12-24` → `24/12/2026`. */
export function formatDay(day: string): string {
  const [year, month, date] = day.split('-');
  return `${date}/${month}/${year}`;
}

/** `2026-12-24` → `24/12` when `today` is in 2026 too; the whole date otherwise. */
export function shortDay(day: string, today: string): string {
  const [year, month, date] = day.split('-');
  if (year !== today.slice(0, 4)) return formatDay(day);
  return `${date}/${month}`;
}

/** Past once its last day is before `today` (`YYYY-MM-DD`); past periods stay as history. */
export function isPastPeriod(period: { startsOn: string; endsOn: string }, today: string): boolean {
  return period.endsOn < today;
}

/** Today in this browser, `YYYY-MM-DD` (en-CA writes dates that way). */
export function todayHere(): string {
  return new Intl.DateTimeFormat('en-CA').format(new Date());
}
