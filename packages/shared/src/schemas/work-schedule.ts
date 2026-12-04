// A person's work schedule (Configurações › Usuários, user request 2026-11-29): for each weekday,
// the hours they are expected to work (Carga horária), their shift (Turno) and lunch break
// (Intervalo de almoço); and their time off (Férias / folgas), dated periods with an optional
// note. Times are clock times of the company's day (`HH:MM`), days are `YYYY-MM-DD`.
//
// The rules live here once, as problem codes, so the server refuses what the panel already warns
// about in pt-BR (apps/web/src/settings/workSchedule.ts maps the codes to messages). A shift that
// crosses midnight is not supported: the finish must come after the start on the same day.
import { z } from 'zod';
import { textInput } from '../text.js';
import { hasAnyField, idInput, NO_FIELDS_MESSAGE } from './common.js';
import { holidayResponse } from './holiday.js';

/** Monday first, as the week is shown and stored (`user_work_schedules.weekday`). */
export const weekdays = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;
export type Weekday = (typeof weekdays)[number];

export const MINUTES_PER_DAY = 24 * 60;
/** Carga horária when nobody set one (brief: 8h a day, Monday to Friday). */
export const DEFAULT_WORK_MINUTES = 8 * 60;
export const TIME_OFF_NOTE_MAX = 500;

/** A clock time, `HH:MM` from 00:00 to 23:59. */
export const clockTimeInput = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

/** One weekday of the schedule. A day off has `workMinutes: 0` and usually no times. */
export type WorkDay = {
  weekday: Weekday;
  workMinutes: number;
  startsAt: string | null;
  endsAt: string | null;
  lunchStartsAt: string | null;
  lunchEndsAt: string | null;
};

export const workDayProblemCodes = [
  'shift_incomplete',
  'shift_ends_before_start',
  'lunch_incomplete',
  'lunch_ends_before_start',
  'lunch_outside_shift',
] as const;
export type WorkDayProblem = (typeof workDayProblemCodes)[number];

/**
 * What is wrong with a day, if anything: the shift needs a start and a finish after it; lunch
 * needs both too, finishes after it starts and sits inside the shift. `HH:MM` strings compare in
 * time order, so plain string comparison is enough.
 */
export function workDayProblems(day: WorkDay): WorkDayProblem[] {
  const problems: WorkDayProblem[] = [];
  const hasShift = day.startsAt !== null && day.endsAt !== null;
  if ((day.startsAt === null) !== (day.endsAt === null)) problems.push('shift_incomplete');
  if (hasShift && day.endsAt! <= day.startsAt!) problems.push('shift_ends_before_start');

  const hasLunch = day.lunchStartsAt !== null && day.lunchEndsAt !== null;
  if ((day.lunchStartsAt === null) !== (day.lunchEndsAt === null)) {
    problems.push('lunch_incomplete');
  }
  if (hasLunch && day.lunchEndsAt! <= day.lunchStartsAt!) problems.push('lunch_ends_before_start');
  const lunchStart = day.lunchStartsAt ?? day.lunchEndsAt;
  const lunchEnd = day.lunchEndsAt ?? day.lunchStartsAt;
  if (lunchStart !== null && lunchEnd !== null) {
    const isInsideShift = hasShift && lunchStart >= day.startsAt! && lunchEnd <= day.endsAt!;
    if (!isInsideShift) problems.push('lunch_outside_shift');
  }
  return problems;
}

/**
 * The week of someone whose schedule was never set: 8 hours Monday to Friday, 08:00–17:00 with
 * lunch 12:00–13:00, weekends off. The report views use the same default (migration 0033).
 */
export function defaultWorkSchedule(): WorkDay[] {
  return weekdays.map((weekday) => {
    const isWeekend = weekday === 'saturday' || weekday === 'sunday';
    if (isWeekend) {
      return {
        weekday,
        workMinutes: 0,
        startsAt: null,
        endsAt: null,
        lunchStartsAt: null,
        lunchEndsAt: null,
      };
    }
    return {
      weekday,
      workMinutes: DEFAULT_WORK_MINUTES,
      startsAt: '08:00',
      endsAt: '17:00',
      lunchStartsAt: '12:00',
      lunchEndsAt: '13:00',
    };
  });
}

export const workDayInput = z.strictObject({
  weekday: z.enum(weekdays),
  workMinutes: z.number().int().min(0).max(MINUTES_PER_DAY),
  startsAt: clockTimeInput.nullable(),
  endsAt: clockTimeInput.nullable(),
  lunchStartsAt: clockTimeInput.nullable(),
  lunchEndsAt: clockTimeInput.nullable(),
});

/**
 * `PUT /users/:id/work-schedule`: the whole week, each weekday once. A day that breaks a rule is
 * refused with its problem code as the message, at `days.<index>`.
 */
export const setWorkScheduleBody = z
  .strictObject({ days: z.array(workDayInput).length(weekdays.length) })
  .superRefine((body, context) => {
    const given = new Set(body.days.map((day) => day.weekday));
    if (given.size !== weekdays.length) {
      context.addIssue({ code: 'custom', path: ['days'], message: 'Send each weekday once' });
    }
    body.days.forEach((day, index) => {
      for (const problem of workDayProblems(day)) {
        context.addIssue({ code: 'custom', path: ['days', index], message: problem });
      }
    });
  });
export type SetWorkScheduleBody = z.infer<typeof setWorkScheduleBody>;

export const workDayResponse = workDayInput;

/** `GET /users/:id/work-schedule`: the week, Monday first. `isDefault`: never set, the default. */
export const workScheduleResponse = z.object({
  days: z.array(workDayResponse),
  isDefault: z.boolean(),
  holidays: z.array(holidayResponse).default([]),
});
export type WorkScheduleResponse = z.infer<typeof workScheduleResponse>;

// ---------- Férias / folgas ----------

export const timeOffProblemCodes = ['time_off_ends_before_start', 'time_off_too_long'] as const;
export type TimeOffProblem = (typeof timeOffProblemCodes)[number];

/**
 * The longest period, in days: a year, leap day included. Longer is surely a typo in the year,
 * and `report_time_off` counts the days of a period with a table of 1000.
 */
export const TIME_OFF_MAX_DAYS = 366;

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

/** Days from the first to the last day, both included (`YYYY-MM-DD`, read as UTC dates). */
export function timeOffDays(period: { startsOn: string; endsOn: string }): number {
  const start = Date.parse(`${period.startsOn}T00:00:00Z`);
  const end = Date.parse(`${period.endsOn}T00:00:00Z`);
  return Math.round((end - start) / MILLISECONDS_PER_DAY) + 1;
}

/** A period may be a single day; it may not end before it starts nor last over a year. */
export function timeOffProblems(period: { startsOn: string; endsOn: string }): TimeOffProblem[] {
  if (period.endsOn < period.startsOn) return ['time_off_ends_before_start'];
  if (timeOffDays(period) > TIME_OFF_MAX_DAYS) return ['time_off_too_long'];
  return [];
}

const noteInput = textInput({ max: TIME_OFF_NOTE_MAX }).nullable();

function refinePeriod(
  period: { startsOn?: string; endsOn?: string },
  context: z.RefinementCtx,
): void {
  if (period.startsOn === undefined || period.endsOn === undefined) return;
  for (const problem of timeOffProblems({ startsOn: period.startsOn, endsOn: period.endsOn })) {
    context.addIssue({ code: 'custom', path: ['endsOn'], message: problem });
  }
}

/** `POST /users/:id/time-off`. */
export const timeOffBody = z
  .strictObject({
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    note: noteInput.optional(),
  })
  .superRefine(refinePeriod);
export type TimeOffBody = z.input<typeof timeOffBody>;

/** `PATCH /users/:id/time-off/:timeOffId`: the fields to change; `note: null` clears it. */
export const updateTimeOffBody = z
  .strictObject({
    startsOn: z.iso.date().optional(),
    endsOn: z.iso.date().optional(),
    note: noteInput.optional(),
  })
  .refine(hasAnyField, NO_FIELDS_MESSAGE)
  .superRefine(refinePeriod);
export type UpdateTimeOffBody = z.input<typeof updateTimeOffBody>;

export const timeOffResponse = z.object({
  id: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  note: z.string().nullable(),
});
export type TimeOffResponse = z.infer<typeof timeOffResponse>;

/** `GET /users/:id/time-off`: every period, past ones too (they are history), latest first. */
export const timeOffListResponse = z.object({ items: z.array(timeOffResponse) });
export type TimeOffListResponse = z.infer<typeof timeOffListResponse>;

/** `/users/:id/time-off/:timeOffId` path parameters. */
export const timeOffParams = z.object({ id: idInput, timeOffId: idInput });
