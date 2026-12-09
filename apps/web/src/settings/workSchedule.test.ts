import { defaultWorkSchedule } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  draftsFrom,
  formatDay,
  hoursText,
  isPastPeriod,
  minutesFromHoursText,
  readWeek,
  sameWeek,
  shortDay,
  weekMinutes,
} from './workSchedule.js';

describe('hours as people type them', () => {
  it('reads whole hours, a comma or a dot, and hours:minutes', () => {
    expect(minutesFromHoursText('8')).toBe(480);
    expect(minutesFromHoursText('7,5')).toBe(450);
    expect(minutesFromHoursText('7.5')).toBe(450);
    expect(minutesFromHoursText('7:30')).toBe(450);
    expect(minutesFromHoursText(' 6 ')).toBe(360);
  });

  it('reads an empty box as a day off', () => {
    expect(minutesFromHoursText('')).toBe(0);
  });

  it('refuses what is no number of hours, or more than a day', () => {
    expect(minutesFromHoursText('oito')).toBeNull();
    expect(minutesFromHoursText('25')).toBeNull();
    expect(minutesFromHoursText('7:75')).toBeNull();
    expect(minutesFromHoursText('-1')).toBeNull();
  });

  it('shows whole hours plainly and the rest as hours:minutes', () => {
    expect(hoursText(480)).toBe('8');
    expect(hoursText(0)).toBe('0');
    expect(hoursText(450)).toBe('7:30');
    expect(hoursText(445)).toBe('7:25');
  });
});

describe('the week being edited', () => {
  it('goes back to the same week it came from', () => {
    const week = defaultWorkSchedule();
    const read = readWeek(draftsFrom(week));
    expect(read.days).toEqual(week);
    expect(read.problems.every((problems) => problems.length === 0)).toBe(true);
    expect(sameWeek(read.days!, week)).toBe(true);
  });

  it('says which day is wrong, and why', () => {
    const drafts = draftsFrom(defaultWorkSchedule());
    drafts[0] = { ...drafts[0]!, lunchStartsAt: '17:30', lunchEndsAt: '18:30' };
    drafts[1] = { ...drafts[1]!, hours: 'muito' };

    const read = readWeek(drafts);

    expect(read.days).toBeNull();
    expect(read.problems[0]).toEqual(['lunch_outside_shift']);
    expect(read.problems[1]).toEqual(['hours_invalid']);
  });

  it('adds the hours of the week', () => {
    expect(weekMinutes(defaultWorkSchedule())).toBe(40 * 60);
  });
});

describe('time off', () => {
  it('shows days the Brazilian way', () => {
    expect(formatDay('2026-12-24')).toBe('24/12/2026');
  });

  it('leaves the year out of a day of this year, in the Usuários table', () => {
    expect(shortDay('2026-12-24', '2026-12-09')).toBe('24/12');
    expect(shortDay('2027-01-04', '2026-12-09')).toBe('04/01/2027');
  });

  it('is past once its last day is before today', () => {
    const period = { startsOn: '2026-12-24', endsOn: '2026-12-28' };
    expect(isPastPeriod(period, '2026-12-29')).toBe(true);
    expect(isPastPeriod(period, '2026-12-28')).toBe(false);
    expect(isPastPeriod(period, '2026-12-01')).toBe(false);
  });
});
