// Match civil calendar days, so recurrence and time-zone conversion stay separate concerns.
export type HolidayDay = { holidayOn: string; isAnnual: boolean };
export function isHolidayOn(holidays: readonly HolidayDay[], day: string): boolean {
  return holidays.some((holiday) =>
    holiday.isAnnual ? holiday.holidayOn.slice(5) === day.slice(5) : holiday.holidayOn === day,
  );
}
