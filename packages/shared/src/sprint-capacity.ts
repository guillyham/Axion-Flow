// Pure capacity over inclusive civil days; callers supply company-local dates, never instants.
import { isHolidayOn, type HolidayDay } from './holidays.js';
import { defaultWorkSchedule, weekdays, type WorkDay } from './schemas/work-schedule.js';

export function sprintCapacityMinutes(input: {
  startsOn: string | null;
  endsOn: string | null;
  schedule?: readonly Pick<WorkDay, 'weekday' | 'workMinutes'>[];
  holidays?: readonly HolidayDay[];
  timeOff?: readonly { startsOn: string; endsOn: string }[];
}): number | null {
  if (!input.startsOn || !input.endsOn || input.endsOn < input.startsOn) return null;
  const start = Date.parse(`${input.startsOn}T00:00:00Z`);
  const end = Date.parse(`${input.endsOn}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const schedule = input.schedule?.length ? input.schedule : defaultWorkSchedule();
  const minutes = new Map(schedule.map((day) => [day.weekday, Math.max(0, day.workMinutes)]));
  let capacity = 0;
  for (let instant = start; instant <= end; instant += 86_400_000) {
    const date = new Date(instant);
    const day = date.toISOString().slice(0, 10);
    if (isHolidayOn(input.holidays ?? [], day)) continue;
    if (input.timeOff?.some((off) => off.startsOn <= day && off.endsOn >= day)) continue;
    capacity += minutes.get(weekdays[(date.getUTCDay() + 6) % 7]!) ?? 0;
  }
  return capacity;
}
