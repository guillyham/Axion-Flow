// Timer counting intersects activation with shift windows, including local-day and DST boundaries.
import { describe, expect, it } from 'vitest';
import { projectTimer, scheduledTimerPieces, type TimerSchedule } from './timer-schedule.js';
import { weekdays } from './schemas/work-schedule.js';

const schedule: TimerSchedule = {
  timeZone: 'America/Sao_Paulo',
  timeOff: [],
  days: weekdays.map((weekday) => ({
    weekday,
    workMinutes: ['saturday', 'sunday'].includes(weekday) ? 0 : 510,
    startsAt: '08:00',
    endsAt: '16:30',
    lunchStartsAt: '12:00',
    lunchEndsAt: '13:00',
  })),
};
const pieces = (from: string, to: string, work = schedule) =>
  scheduledTimerPieces(new Date(from), new Date(to), work);
const seconds = (from: string, to: string, work = schedule) =>
  pieces(from, to, work).reduce((sum, day) => sum + day.durationSeconds, 0);

describe('scheduled timer counting', () => {
  it('excludes exact and annual holidays, including without a saved shift, using the local day', () => {
    for (const days of [schedule.days, null]) {
      const work = { ...schedule, days, holidays: [{ holidayOn: '2020-12-02', isAnnual: true }] };
      expect(seconds('2026-12-02T11:00:00Z', '2026-12-02T19:00:00Z', work)).toBe(0);
      expect(seconds('2026-12-03T11:00:00Z', '2026-12-03T11:01:00Z', work)).toBe(60);
      expect(
        projectTimer(new Date('2026-12-02T11:00:00Z'), new Date('2026-12-02T12:00:00Z'), work)
          .countingUntil,
      ).toBeNull();
    }
    expect(
      seconds('2026-12-03T02:59:00Z', '2026-12-03T03:01:00Z', {
        ...schedule,
        days: null,
        holidays: [{ holidayOn: '2026-12-02', isAnnual: false }],
      }),
    ).toBe(60);
    expect(
      seconds('2027-12-02T11:00:00Z', '2027-12-02T11:01:00Z', {
        ...schedule,
        days: null,
        holidays: [{ holidayOn: '2026-12-02', isAnnual: false }],
      }),
    ).toBe(60);
  });
  it('counts no seconds before 08:00 and begins exactly at the shift boundary', () => {
    expect(seconds('2026-12-02T10:54:00Z', '2026-12-02T10:59:59Z')).toBe(0);
    expect(seconds('2026-12-02T10:54:00Z', '2026-12-02T11:00:01Z')).toBe(1);
  });
  it('excludes lunch and stops exactly at the end of the shift without scaling to the daily load', () => {
    expect(seconds('2026-12-02T10:00:00Z', '2026-12-02T20:00:00Z')).toBe(7.5 * 3600);
    expect(seconds('2026-12-02T15:00:00Z', '2026-12-02T16:00:00Z')).toBe(0);
  });
  it('splits overnight activations by company day and counts only each day’s working windows', () => {
    expect(
      pieces('2026-12-02T19:29:00Z', '2026-12-03T11:01:00Z').map((piece) => [
        piece.workedOn,
        piece.durationSeconds,
      ]),
    ).toEqual([
      ['2026-12-02', 60],
      ['2026-12-03', 60],
    ]);
  });
  it('excludes weekends and inclusive saved time off', () => {
    expect(seconds('2026-12-05T11:00:00Z', '2026-12-06T19:00:00Z')).toBe(0);
    expect(
      seconds('2026-12-02T11:00:00Z', '2026-12-03T19:00:00Z', {
        ...schedule,
        timeOff: [{ startsOn: '2026-12-02', endsOn: '2026-12-03' }],
      }),
    ).toBe(0);
  });
  it('preserves unrestricted timers when no shift has been saved, and preserves whole clock seconds', () => {
    expect(
      seconds('2026-12-02T10:00:00.900Z', '2026-12-02T10:00:01.100Z', { ...schedule, days: null }),
    ).toBe(1);
    expect(seconds('2026-12-02T11:00:00.900Z', '2026-12-02T11:00:01.100Z')).toBe(1);
  });
  it.each([
    ['2026-03-08T06:00:00Z', '2026-03-08T08:00:00Z', '01:00', '04:00', 7200],
    ['2026-11-01T04:00:00Z', '2026-11-01T08:00:00Z', '01:00', '02:00', 7200],
  ])('counts real eligible seconds through DST: %s', (from, to, start, end, expected) => {
    const work = {
      ...schedule,
      timeZone: 'America/New_York',
      days: schedule.days!.map((day) => ({
        ...day,
        workMinutes: 480,
        startsAt: start,
        endsAt: end,
        lunchStartsAt: null,
        lunchEndsAt: null,
      })),
    };
    expect(seconds(from, to, work)).toBe(expected);
  });
  it('projects a frozen counter before the shift and a bounded counter inside it', () => {
    const started = new Date('2026-12-02T10:54:00Z');
    expect(projectTimer(started, new Date('2026-12-02T10:59:00Z'), schedule)).toEqual({
      seconds: 0,
      asOf: '2026-12-02T10:59:00.000Z',
      countingUntil: null,
      nextChangeAt: '2026-12-02T11:00:00.000Z',
    });
    expect(projectTimer(started, new Date('2026-12-02T11:02:00Z'), schedule)).toMatchObject({
      seconds: 120,
      countingUntil: '2026-12-02T15:00:00.000Z',
      nextChangeAt: '2026-12-02T15:00:00.000Z',
    });
  });
});
