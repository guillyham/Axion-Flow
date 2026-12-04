// The zone offsets behind the report views' local times (time-zone-offsets.ts, migration 0015).
import { REPORT_TIME_ZONES, timeZoneOffsetRows, utcOffsetMinutes } from './time-zone-offsets.js';

test('São Paulo is UTC−3 today and was UTC−2 in the summer of 2018', () => {
  expect(utcOffsetMinutes('America/Sao_Paulo', Date.UTC(2026, 0, 15))).toBe(-180);
  expect(utcOffsetMinutes('America/Sao_Paulo', Date.UTC(2018, 0, 10))).toBe(-120);
  expect(utcOffsetMinutes('UTC', Date.UTC(2026, 0, 15))).toBe(0);
});

test('the last summer time in São Paulo ended at 02:00 UTC on 17 February 2019', () => {
  const rows = timeZoneOffsetRows('America/Sao_Paulo');
  const last = rows.at(-1)!;

  expect(last.startsAt.toISOString()).toBe('2019-02-17T02:00:00.000Z');
  expect(last.utcOffsetMinutes).toBe(-180);
});

test('each zone is covered from the year 1000 to 9999 without gaps or overlaps', () => {
  for (const zone of REPORT_TIME_ZONES) {
    const rows = timeZoneOffsetRows(zone);

    expect(rows[0]!.startsAt.toISOString()).toBe('1000-01-01T00:00:00.000Z');
    expect(rows.at(-1)!.endsAt.toISOString()).toBe('9999-12-31T00:00:00.000Z');
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i]!.startsAt).toEqual(rows[i - 1]!.endsAt);
    }
  }
});
