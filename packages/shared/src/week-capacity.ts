// The period a person's capacity covers when no sprint is running for them: the company's current
// week, Monday to Sunday (the week starts on Monday, as work schedules store it). Callers pass the
// company-local civil day (`localDate`), never an instant, like `sprintCapacityMinutes`.

const DAY_MS = 86_400_000;

/** Monday and Sunday (`YYYY-MM-DD`) of the week a civil day falls in. */
export function weekContaining(day: string): { startsOn: string; endsOn: string } {
  const instant = Date.parse(`${day}T00:00:00Z`);
  const daysSinceMonday = (new Date(instant).getUTCDay() + 6) % 7;
  const monday = instant - daysSinceMonday * DAY_MS;
  const sunday = monday + 6 * DAY_MS;
  return {
    startsOn: new Date(monday).toISOString().slice(0, 10),
    endsOn: new Date(sunday).toISOString().slice(0, 10),
  };
}
