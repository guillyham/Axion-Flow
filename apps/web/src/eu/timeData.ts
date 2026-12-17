// The Eu screen's time, read from the person's own time entries (spec §15, §24): the task counting
// now, the Tempo week with its records, the minutes already counted on
// each task of a day (Ajustar horas), and saving that dialog's changes as manual entries.
//
// Dates are the `worked_on` day the server gave each entry, in the company's time zone, and
// `YYYY-MM-DD` strings throughout, so no time zone moves an entry to another day here. Targets
// come from the saved weekday schedule, with approved time off reducing a day's target to zero.
// A day of time off is Férias (owner, 2026-12-10): its requirement counts as met and the screen
// says so; the hours logged on it stay as they are.
import {
  weekdays,
  isHolidayOn,
  type HolidayDay,
  type WorkDay,
  type TimeOffResponse,
  type DayJustificationResponse,
  type TimeEntryResponse,
} from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import {
  meQuery,
  myTimerQuery,
  timeEntriesQuery,
  workScheduleQuery,
  timeOffQuery,
} from '../queries.js';
import { countedSinceSnapshot } from '../time/runningTime.js';
import { runningTaskAsAsked, useNow, useRefreshTime, type PendingTimer } from '../time/useTimer.js';
import { weekDates, type DayOffReason } from './week.js';
import { useDayJustifications } from './justifications.js';

/** One counted period of a day ("08:30 – 10:05", task, source, duration). */
export type TimeEntry = {
  id: string;
  taskNumber: number;
  taskTitle: string;
  /** Null for a manual or imported period, which has a duration but no start. */
  startedAt: string | null;
  /** Null while the timer is still running ("agora"). */
  endedAt: string | null;
  minutes: number;
  source: 'timer' | 'manual' | 'imported';
};

/** One day of the Tempo week (spec §24). */
export type TimeDay = {
  /** `YYYY-MM-DD`, in the company's time zone. */
  date: string;
  workedMinutes: number;
  /** The saved target; 0 on a day off, null until the schedule is known. */
  expectedMinutes: number | null;
  /** Why the day has no target: the person's time off (Férias), a holiday, or neither. */
  offReason: DayOffReason;
  /** The reason the day was justified with, if it was. */
  justification: string | null;
  entries: TimeEntry[];
};

/** A week of the Tempo tab: the daily goal set by the P.O., and the days that have records. */
export type TimeWeek = {
  /** The common positive weekday target; null while unknown or when weekdays differ. */
  dailyGoalMinutes: number | null;
  days: TimeDay[];
};

/** One change of the Ajustar dialog: minutes added (positive) or taken (negative) on a task. */
export type TimeAdjustment = {
  taskNumber: number;
  minutes: number;
  /** Kept by the dialog; time entries have no team, so it is not saved. */
  teamId: string | null;
  stageId: string | null;
};

const NO_ENTRIES: readonly TimeEntryResponse[] = [];

function minutesOf(entry: TimeEntryResponse): number {
  return Math.floor(entry.durationSeconds / 60);
}

function toTimeEntry(entry: TimeEntryResponse): TimeEntry {
  return {
    id: entry.id,
    taskNumber: entry.taskNumber,
    taskTitle: entry.taskTitle,
    startedAt: entry.startedAt,
    endedAt: entry.endedAt,
    minutes: minutesOf(entry),
    source: entry.source,
  };
}

function sumMinutes(entries: readonly TimeEntryResponse[]): number {
  return entries.reduce((total, entry) => total + entry.durationSeconds, 0) / 60;
}

/** The entries with the running one counted up to `nowMs`: the answer has it up to when it was made. */
export function countedUpTo(
  entries: readonly TimeEntryResponse[],
  nowMs: number,
): readonly TimeEntryResponse[] {
  return entries.map((entry) =>
    entry.runningTime === undefined
      ? entry
      : {
          ...entry,
          durationSeconds: entry.durationSeconds + countedSinceSnapshot(entry.runningTime, nowMs),
        },
  );
}

/** The person's entries from `from` to `to`, both days included; the running one counts on. */
function useMyEntries(from: string, to: string) {
  const query = useQuery(timeEntriesQuery(from, to));
  const entries = query.data ?? NO_ENTRIES;
  const nowMs = useNow(entries.some((entry) => entry.runningTime !== undefined));
  return { isSuccess: query.isSuccess, entries: countedUpTo(entries, nowMs) };
}

/** Time off wins over a holiday on the same day: the person was on Férias either way. */
function dayOffReason(
  date: string,
  timeOff: readonly TimeOffResponse[],
  holidays: readonly HolidayDay[],
): DayOffReason {
  if (timeOff.some((period) => period.startsOn <= date && date <= period.endsOn)) return 'timeOff';
  if (isHolidayOn(holidays, date)) return 'holiday';
  return null;
}

/** Include empty days when their targets are known, so missing work remains visible. */
export function weekDays(
  dates: readonly string[],
  entries: readonly TimeEntryResponse[],
  justifications: readonly DayJustificationResponse[] = [],
  schedule?: readonly WorkDay[],
  timeOff: readonly TimeOffResponse[] = [],
  holidays: readonly HolidayDay[] = [],
): TimeDay[] {
  const days: TimeDay[] = [];
  for (const date of dates) {
    const ofDay = entries.filter((entry) => entry.workedOn === date);
    const justification = justifications.find((entry) => entry.workedOn === date);
    if (ofDay.length === 0 && !justification && !schedule) continue;
    const weekdayIndex = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
    const weekday = weekdays[weekdayIndex];
    const offReason = dayOffReason(date, timeOff, holidays);
    let expectedMinutes: number | null = null;
    if (schedule)
      expectedMinutes =
        offReason !== null
          ? 0
          : (schedule.find((day) => day.weekday === weekday)?.workMinutes ?? null);
    days.push({
      date,
      workedMinutes: Math.floor(sumMinutes(ofDay)),
      expectedMinutes,
      offReason,
      justification: justification ? (justification.reason ?? justification.details) : null,
      entries: ofDay.map(toTimeEntry),
    });
  }
  return days;
}

/** Minutes on each task in a list of entries, by task number. */
export function minutesByTask(entries: readonly TimeEntryResponse[]): ReadonlyMap<number, number> {
  const seconds = new Map<number, number>();
  for (const entry of entries) {
    seconds.set(entry.taskNumber, (seconds.get(entry.taskNumber) ?? 0) + entry.durationSeconds);
  }
  const minutes = new Map<number, number>();
  for (const [taskNumber, total] of seconds) minutes.set(taskNumber, Math.floor(total / 60));
  return minutes;
}

/** The task whose timer is counting now, if any (one per person, spec §15). */
export function useRunningTaskNumber(): number | null {
  return useQuery(myTimerQuery).data?.running?.taskNumber ?? null;
}

/**
 * The running task as Eu's list shows it: the play or pause `timer` has on its way counts already,
 * so the row moves the moment it is pressed (time/useTimer.ts, `runningTaskAsAsked`).
 */
export function useListRunningTaskNumber(timer: { pending: PendingTimer | null }): number | null {
  return runningTaskAsAsked(useRunningTaskNumber(), timer.pending);
}

/** The week ending on `lastDate` (`YYYY-MM-DD`): the goal and the days that have records. */
export function useTimeWeek(lastDate: string): TimeWeek {
  const dates = weekDates(lastDate);
  const { entries, isSuccess } = useMyEntries(dates[0] ?? lastDate, lastDate);
  const justifications = useDayJustifications(dates[0] ?? lastDate, lastDate);
  const me = useQuery(meQuery).data;
  const schedule = useQuery({ ...workScheduleQuery(me?.id ?? ''), enabled: me !== undefined });
  const timeOff = useQuery({ ...timeOffQuery(me?.id ?? ''), enabled: me !== undefined });
  const known = isSuccess && schedule.isSuccess && timeOff.isSuccess;
  const goals = new Set(
    known
      ? schedule.data.days.filter((day) => day.workMinutes > 0).map((day) => day.workMinutes)
      : [],
  );
  const dailyGoalMinutes = !known || goals.size > 1 ? null : ([...goals][0] ?? 0);
  return {
    dailyGoalMinutes,
    days: weekDays(
      dates,
      entries,
      justifications.data ?? [],
      known ? schedule.data.days : undefined,
      timeOff.data?.items ?? [],
      schedule.data?.holidays ?? [],
    ),
  };
}

/** Minutes already counted on each task on `date`, by task number (the Ajustar list). */
export function useDayTaskMinutes(date: string): ReadonlyMap<number, number> {
  return minutesByTask(useMyEntries(date, date).entries);
}

/**
 * Saves the Ajustar horas changes of a day; each one becomes a manual entry on that day (§24).
 * One request per task, in order; the first refusal (time below zero, say) stops the rest and is
 * thrown, and the time on screen is read again either way.
 */
export function useSaveTimeAdjustments() {
  const refreshTime = useRefreshTime();
  return async (date: string, adjustments: readonly TimeAdjustment[]): Promise<void> => {
    try {
      for (const adjustment of adjustments) {
        await api.addTimeEntry(adjustment.taskNumber, {
          workedOn: date,
          durationSeconds: adjustment.minutes * 60,
          note: null,
          // No stage picked: the entry takes the stage the task is in now.
          stageId: adjustment.stageId ?? undefined,
        });
      }
    } finally {
      await refreshTime(adjustments.map((adjustment) => adjustment.taskNumber));
    }
  };
}
