// Calendar days as `YYYY-MM-DD` strings, the way the sprint charts and the project pages count
// them: a day is a date in the company's time zone (spec §15, "Day attribution"), so stepping
// from one to the next is plain date arithmetic, with no clock or daylight saving involved. The
// strings also sort as dates.

const MS_PER_DAY = 86_400_000;

function toUtcNoon(day: string): number {
  return Date.parse(`${day}T12:00:00.000Z`);
}

/** The day `count` days after `day` (before it when negative). */
export function addDays(day: string, count: number): string {
  return new Date(toUtcNoon(day) + count * MS_PER_DAY).toISOString().slice(0, 10);
}

/** How many days from `from` to `to`: 0 for the same day, negative when `to` comes first. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcNoon(to) - toUtcNoon(from)) / MS_PER_DAY);
}

/** Every day from `first` to `last`, both included; none when `last` comes first. */
export function everyDay(first: string, last: string): string[] {
  const days: string[] = [];
  for (let day = first; day <= last; day = addDays(day, 1)) days.push(day);
  return days;
}

export function laterDay(first: string, second: string): string {
  return first > second ? first : second;
}

export function earlierDay(first: string, second: string): string {
  return first < second ? first : second;
}
