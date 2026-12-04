// The filter sidebar's real filters (board.dc.html, "Filtros"): the fields whose data the board
// already has. Responsável, Criada por, Projeto, Cliente (through the task's project), Tipo, Tags
// and Coluna keep the tasks with any of the values picked; each date field keeps the tasks in one
// window. Different fields all have to
// match. The sidebar's other fields wait for their data (pending/board.ts) and filter nothing.
//
// The filters are kept in the browser, per board (useBoardFilters.ts), so they survive a reload;
// readStoredFilters checks what comes back, since an old or broken value must not break the board;
// a value kept before a list field existed reads that field as empty.
//
// The columns load 30 cards, then 20 at a time, so the server does the filtering: serverFilters.ts turns
// these filters into the query, each date window as the range `windowRange` gives.
import type { DateRange } from '@rr/shared';
import { startOfDay } from './dueState.js';

export type DateField = 'due' | 'start' | 'created' | 'updated';
export type DateWindow = 'overdue' | 'today' | 'next7' | 'last7' | 'last30' | 'none';

export type BoardFilters = {
  boardIds?: readonly string[];
  followerIds?: readonly string[];
  urgentValues?: readonly string[];
  assigneeIds: readonly string[];
  creatorIds: readonly string[];
  projectIds: readonly string[];
  clientIds: readonly string[];
  typeIds: readonly string[];
  tagIds: readonly string[];
  stageIds: readonly string[];
  dates: Readonly<Partial<Record<DateField, DateWindow>>>;
};

export type ListField =
  | 'assigneeIds'
  | 'creatorIds'
  | 'projectIds'
  | 'clientIds'
  | 'typeIds'
  | 'tagIds'
  | 'stageIds'
  | 'boardIds'
  | 'followerIds'
  | 'urgentValues';

export const LIST_FIELDS: readonly ListField[] = [
  'boardIds',
  'followerIds',
  'urgentValues',
  'assigneeIds',
  'creatorIds',
  'projectIds',
  'clientIds',
  'typeIds',
  'tagIds',
  'stageIds',
];

export const DATE_FIELDS: readonly DateField[] = ['due', 'start', 'created', 'updated'];
export const PERSON_SCOPE_FIELDS = {
  mine: 'assigneeIds',
  created: 'creatorIds',
  follow: 'followerIds',
} as const;

/** Fixed screen constraints must not leave an invisible, contradictory sidebar filter active. */
export function withoutListFields(
  filters: BoardFilters,
  hidden: readonly ListField[],
): BoardFilters {
  const next = { ...filters };
  for (const field of hidden) next[field] = [];
  return next;
}

/**
 * The windows each date field offers. Entrega and Início are plans, so they look ahead (and a
 * due date can be overdue); Criada em and Atualizada em are history, so they look back.
 */
export const DATE_WINDOWS: Record<DateField, readonly DateWindow[]> = {
  due: ['overdue', 'today', 'next7', 'none'],
  start: ['today', 'next7', 'none'],
  created: ['today', 'last7', 'last30'],
  updated: ['today', 'last7', 'last30'],
};

export const NO_FILTERS: BoardFilters = {
  boardIds: [],
  followerIds: [],
  urgentValues: [],
  assigneeIds: [],
  creatorIds: [],
  projectIds: [],
  clientIds: [],
  typeIds: [],
  tagIds: [],
  stageIds: [],
  dates: {},
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The times a date window keeps, from (inclusive) until (exclusive), counted from the start of
 * the person's day; or no date at all.
 */
export function windowRange(window: DateWindow, now: Date): DateRange {
  const today = startOfDay(now).getTime();
  const tomorrow = today + DAY_MS;
  const range = (from: number | null, until: number | null): DateRange => ({
    none: false,
    from: from === null ? null : new Date(from),
    until: until === null ? null : new Date(until),
  });
  switch (window) {
    case 'none':
      return { none: true };
    case 'overdue':
      return range(null, today);
    case 'today':
      return range(today, tomorrow);
    case 'next7':
      return range(today, today + 8 * DAY_MS);
    case 'last7':
      return range(today - 7 * DAY_MS, tomorrow);
    case 'last30':
      return range(today - 30 * DAY_MS, tomorrow);
  }
}

/** How many fields have a value: the sidebar's "2 ativos". */
export function activeFieldCount(filters: BoardFilters): number {
  const lists = LIST_FIELDS.filter((field) => (filters[field] ?? []).length > 0).length;
  const dates = DATE_FIELDS.filter((field) => filters.dates[field] !== undefined).length;
  return lists + dates;
}

/** The filters the browser kept, checked; anything unexpected starts clean. */
export function readStoredFilters(stored: string | null): BoardFilters {
  if (stored === null) return NO_FILTERS;
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return NO_FILTERS;
  }
  if (typeof value !== 'object' || value === null) return NO_FILTERS;
  const withEveryField = { ...NO_FILTERS, ...value };
  return isBoardFilters(withEveryField) ? withEveryField : NO_FILTERS;
}

function isBoardFilters(value: unknown): value is BoardFilters {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const listsOk = LIST_FIELDS.every((field) => isStringList(record[field]));
  return listsOk && isDateChoice(record.dates);
}

function isStringList(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isDateChoice(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(value).every(
    ([field, window]) =>
      DATE_FIELDS.includes(field as DateField) &&
      DATE_WINDOWS[field as DateField].includes(window as DateWindow),
  );
}
