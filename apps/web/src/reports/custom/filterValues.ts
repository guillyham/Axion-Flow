// The values of a custom report's filter screen: what each filter starts with (the SQL's own
// values) and how a date-and-time travels between the SQL's text and the browser's input.
import type { CustomReportFilter, CustomReportFilterValues } from '@rr/shared';

/** Every filter at the value the SQL gives it. */
export function defaultFilterValues(filters: CustomReportFilter[]): CustomReportFilterValues {
  return Object.fromEntries(filters.map((filter) => [filter.id, filter.defaultValue]));
}

/**
 * A date-and-time as `<input type="datetime-local">` wants it: `2026-12-01 08:00:00` becomes
 * `2026-12-01T08:00`, and a date alone starts at midnight.
 */
export function toDateTimeInput(value: string | null): string {
  if (!value) return '';
  const [day, time = '00:00'] = value.trim().split(/[ T]/);
  return `${day}T${time.slice(0, 5)}`;
}
