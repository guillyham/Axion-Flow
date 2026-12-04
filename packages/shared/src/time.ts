// How time is counted (spec §15, §19), shared by the server and the web so both agree.
//
// - Day attribution: time belongs to the calendar day it happened on in the company's time zone,
//   and a stretch that crosses midnight there is split, one piece per day (`splitAtMidnights`).
// - Seconds are whole seconds of the clock: a piece from 10:00:00.900 to 10:00:01.100 is one
//   second, because the clock ticked once. Pieces then always add up to the whole stretch.
// - Who may run a timer on a task (`canTrackTime`): its assignees, or anyone when nobody is
//   assigned (the team's rule).

/** One day's share of a stretch of time. `workedOn` is `YYYY-MM-DD` in the zone it was split in. */
export type DayPiece = {
  startedAt: Date;
  endedAt: Date;
  workedOn: string;
  durationSeconds: number;
};

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** The calendar day (`YYYY-MM-DD`) an instant falls on in a time zone. */
export function localDate(at: Date, timeZone: string): string {
  let formatter = dateFormatters.get(timeZone);
  if (!formatter) {
    // en-CA writes dates as YYYY-MM-DD.
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateFormatters.set(timeZone, formatter);
  }
  return formatter.format(at);
}

/** Whole clock seconds from one instant to another (see the top of this file). */
export function wholeSecondsBetween(from: Date, to: Date): number {
  return Math.floor(to.getTime() / 1000) - Math.floor(from.getTime() / 1000);
}

// A local day is never longer than 25 hours, so the next day starts within 26 hours of any moment.
const SEARCH_WINDOW_MS = 26 * 3_600_000;

/**
 * The first instant after `at` that is on a later local day: the next midnight, or the first
 * moment of a day whose midnight the clocks skipped (São Paulo's daylight saving, until 2019).
 * Found by halving, because a zone's offset can change on the very day being looked for.
 */
function startOfNextDay(at: number, timeZone: string): number {
  const today = localDate(new Date(at), timeZone);
  let stillToday = at;
  let nextDay = at + SEARCH_WINDOW_MS;
  while (nextDay - stillToday > 1) {
    const middle = Math.floor((stillToday + nextDay) / 2);
    if (localDate(new Date(middle), timeZone) === today) stillToday = middle;
    else nextDay = middle;
  }
  return nextDay;
}

/**
 * Splits the stretch from `startedAt` to `endedAt` at every midnight of `timeZone` (spec §15).
 * The pieces cover the stretch exactly, in order, one per day; a stretch of no time is one empty
 * piece. Throws when `endedAt` is before `startedAt`.
 */
export function splitAtMidnights(startedAt: Date, endedAt: Date, timeZone: string): DayPiece[] {
  const end = endedAt.getTime();
  if (end < startedAt.getTime()) throw new RangeError('A stretch cannot end before it starts');

  const pieces: DayPiece[] = [];
  let pieceStart = startedAt.getTime();
  for (;;) {
    const pieceEnd = Math.min(startOfNextDay(pieceStart, timeZone), end);
    const piece = { startedAt: new Date(pieceStart), endedAt: new Date(pieceEnd) };
    pieces.push({
      ...piece,
      workedOn: localDate(piece.startedAt, timeZone),
      durationSeconds: wholeSecondsBetween(piece.startedAt, piece.endedAt),
    });
    if (pieceEnd >= end) return pieces;
    pieceStart = pieceEnd;
  }
}

/**
 * Whether the viewer may press play on a task with these assignees: when they are one of them,
 * or when nobody is (the team's rule). A null viewer (an API token, the system) never may: only
 * people run timers.
 */
export function canTrackTime(assigneeIds: readonly string[], viewerId: string | null): boolean {
  if (viewerId === null) return false;
  if (assigneeIds.length === 0) return true;
  const viewer = viewerId.toUpperCase();
  return assigneeIds.some((assigneeId) => assigneeId.toUpperCase() === viewer);
}
