// Historical offset generator retained for the MySQL migration archive and audit fixtures.
// PostgreSQL reports now use native AT TIME ZONE and its timezone database.
import { pathToFileURL } from 'node:url';

/** Brazil's zones (the company's own and the ones its people may be in), plus UTC. */
export const REPORT_TIME_ZONES = [
  'America/Araguaina',
  'America/Bahia',
  'America/Belem',
  'America/Boa_Vista',
  'America/Campo_Grande',
  'America/Cuiaba',
  'America/Eirunepe',
  'America/Fortaleza',
  'America/Maceio',
  'America/Manaus',
  'America/Noronha',
  'America/Porto_Velho',
  'America/Recife',
  'America/Rio_Branco',
  'America/Santarem',
  'America/Sao_Paulo',
  'UTC',
] as const;

/** One stretch of time, in UTC, during which a zone has the same offset. */
export type TimeZoneOffsetRow = {
  timeZone: string;
  startsAt: Date;
  endsAt: Date;
  utcOffsetMinutes: number;
};

// The first row starts and the last one ends far enough out to hold any date people type.
const EARLIEST = new Date('1000-01-01T00:00:00.000Z');
const LATEST = new Date('9999-12-31T00:00:00.000Z');
const SCAN_FROM = Date.UTC(1970, 0, 1);
const SCAN_UNTIL = Date.UTC(2100, 0, 1);
// Offset changes in these zones are months apart, so a weekly scan finds each one; the exact
// minute is then found by halving the week.
const SCAN_STEP_MS = 7 * 24 * 3_600_000;
const MINUTE_MS = 60_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The zone's offset from UTC at that instant, in minutes (-180 for São Paulo today). */
export function utcOffsetMinutes(timeZone: string, at: number): number {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
    formatters.set(timeZone, formatter);
  }
  const name = formatter.formatToParts(at).find((part) => part.type === 'timeZoneName')!.value;
  // "GMT" for UTC itself, otherwise "GMT-03:00".
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(name);
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}

/** The first minute after `before` (exclusive) up to `after` at which the offset differs. */
function findChange(timeZone: string, before: number, after: number): number {
  const startOffset = utcOffsetMinutes(timeZone, before);
  let low = before;
  let high = after;
  while (high - low > MINUTE_MS) {
    const middle = low + Math.floor((high - low) / 2 / MINUTE_MS) * MINUTE_MS;
    if (utcOffsetMinutes(timeZone, middle) === startOffset) low = middle;
    else high = middle;
  }
  return high;
}

/** The zone's offsets from 1970 to 2100, one row per stretch, covering all time without gaps. */
export function timeZoneOffsetRows(timeZone: string): TimeZoneOffsetRow[] {
  const rows: TimeZoneOffsetRow[] = [];
  let stretchStart = EARLIEST.getTime();
  let offset = utcOffsetMinutes(timeZone, SCAN_FROM);
  for (let at = SCAN_FROM; at < SCAN_UNTIL; at += SCAN_STEP_MS) {
    const next = at + SCAN_STEP_MS;
    if (utcOffsetMinutes(timeZone, next) === offset) continue;
    const change = findChange(timeZone, at, next);
    rows.push({
      timeZone,
      startsAt: new Date(stretchStart),
      endsAt: new Date(change),
      utcOffsetMinutes: offset,
    });
    stretchStart = change;
    offset = utcOffsetMinutes(timeZone, next);
  }
  rows.push({
    timeZone,
    startsAt: new Date(stretchStart),
    endsAt: LATEST,
    utcOffsetMinutes: offset,
  });
  return rows;
}

/** `2019-02-17 02:00:00.000`, the way MySQL writes a DATETIME(3). */
function sqlDateTime(date: Date): string {
  return date.toISOString().replace('T', ' ').replace('Z', '');
}

/** The INSERT statement for every zone of REPORT_TIME_ZONES. */
export function timeZoneOffsetsInsertSql(): string {
  const values = REPORT_TIME_ZONES.flatMap(timeZoneOffsetRows).map(
    (row) =>
      `('${row.timeZone}', '${sqlDateTime(row.startsAt)}', '${sqlDateTime(row.endsAt)}', ${row.utcOffsetMinutes})`,
  );
  return (
    'INSERT INTO `time_zone_offsets` (`time_zone`, `starts_at`, `ends_at`, `utc_offset_minutes`) VALUES\n' +
    values.join(',\n') +
    ';'
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(timeZoneOffsetsInsertSql());
}
