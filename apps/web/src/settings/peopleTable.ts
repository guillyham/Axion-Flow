// What the Configurações › Usuários table sorts and shows beyond a person's own fields (owner,
// 2026-12-09, with Runrun.it's users list as the reference): the columns, each one sortable, and
// the Férias column's "away until" or "next from", worked out from the person's periods off.
import type { UserResponse } from '@rr/shared';
import type { SortDirection, SortState } from '../lists/SortableHeader.js';

/** The table's columns, in order; each sorts the list. */
export const PERSON_COLUMNS = [
  { key: 'person', label: 'settings.users.person', firstDirection: 'asc' },
  { key: 'email', label: 'settings.users.email', firstDirection: 'asc' },
  { key: 'profile', label: 'settings.users.profile', firstDirection: 'asc' },
  // The longest weeks first, as Atividade puts the most active first.
  { key: 'schedule', label: 'settings.users.schedule.title', firstDirection: 'desc' },
  { key: 'timeOff', label: 'settings.users.timeOff.column', firstDirection: 'asc' },
] as const satisfies readonly { key: string; label: string; firstDirection: SortDirection }[];

export type PersonColumnKey = (typeof PERSON_COLUMNS)[number]['key'];

/** By name, A to Z, until a heading is clicked. */
export const DEFAULT_PERSON_SORT: SortState<PersonColumnKey> = { sort: 'person', direction: 'asc' };

/** Away today until `endsOn`, off next from `startsOn`, or no period today or to come. */
export type TimeOffStatus =
  { kind: 'away'; endsOn: string } | { kind: 'coming'; startsOn: string } | { kind: 'none' };

type Period = { startsOn: string; endsOn: string };

/** `today` and the periods' days are `YYYY-MM-DD`, so they compare as text. */
export function timeOffStatus(periods: readonly Period[], today: string): TimeOffStatus {
  const holdingToday = periods.filter(
    (period) => period.startsOn <= today && today <= period.endsOn,
  );
  if (holdingToday.length > 0) {
    const ends = holdingToday.map((period) => period.endsOn).sort();
    return { kind: 'away', endsOn: ends[ends.length - 1]! };
  }
  const starts = periods
    .filter((period) => period.startsOn > today)
    .map((period) => period.startsOn)
    .sort();
  if (starts.length > 0) return { kind: 'coming', startsOn: starts[0]! };
  return { kind: 'none' };
}

/** What a row shows besides the person's own fields; undefined while unknown or not shown. */
export type PersonFacts = {
  profileName?: string;
  weekMinutes?: number;
  timeOff?: TimeOffStatus;
};

type SortValue = string | number | undefined;

/** Away first (soonest back first), then who goes next (soonest first), then everybody else. */
function timeOffSortValue(status: TimeOffStatus | undefined): SortValue {
  if (status === undefined) return undefined;
  if (status.kind === 'away') return `0 ${status.endsOn}`;
  if (status.kind === 'coming') return `1 ${status.startsOn}`;
  return '2';
}

function sortValue(person: UserResponse, column: PersonColumnKey, facts: PersonFacts): SortValue {
  switch (column) {
    case 'person':
      return person.name;
    case 'email':
      return person.email ?? undefined;
    case 'profile':
      return facts.profileName;
    case 'schedule':
      return facts.weekMinutes;
    case 'timeOff':
      return timeOffSortValue(facts.timeOff);
  }
}

function compareValues(a: string | number, b: string | number): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'pt-BR');
}

/**
 * The people in the order of `sort`. An unknown value (no email, a week still loading) goes last
 * whichever way the column is sorted; equal values keep the names' order.
 */
export function sortPeople(
  people: readonly UserResponse[],
  sort: SortState<PersonColumnKey>,
  factsOf: (personId: string) => PersonFacts,
): UserResponse[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  const byName = (a: UserResponse, b: UserResponse) => a.name.localeCompare(b.name, 'pt-BR');
  return [...people].sort((a, b) => {
    const valueA = sortValue(a, sort.sort, factsOf(a.id));
    const valueB = sortValue(b, sort.sort, factsOf(b.id));
    if (valueA === undefined && valueB === undefined) return byName(a, b);
    if (valueA === undefined) return 1;
    if (valueB === undefined) return -1;
    return sign * compareValues(valueA, valueB) || byName(a, b);
  });
}
