import { defaultWorkSchedule } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  draftsFromQuickWeek,
  quickDayMinutes,
  quickWeekOf,
  quickWeekProblems,
  type QuickWeek,
} from './quickWeek.js';
import { draftsFrom, readWeek, type WorkDayDraft } from './workSchedule.js';

const officeHours: QuickWeek = {
  days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
  startsAt: '08:00',
  endsAt: '17:00',
  lunchStartsAt: '12:00',
  lunchEndsAt: '13:00',
};

const withDay = (
  drafts: WorkDayDraft[],
  weekday: WorkDayDraft['weekday'],
  fields: Partial<WorkDayDraft>,
) => drafts.map((draft) => (draft.weekday === weekday ? { ...draft, ...fields } : draft));

describe('reading a week as one line', () => {
  it('reads the default week as Monday to Friday, 08:00–17:00 with lunch 12:00–13:00', () => {
    const drafts = draftsFrom(defaultWorkSchedule());

    expect(quickWeekOf(drafts)).toEqual(officeHours);
  });

  it('does not when one day has another shift', () => {
    const drafts = withDay(draftsFrom(defaultWorkSchedule()), 'friday', {
      endsAt: '16:00',
      hours: '7',
    });

    expect(quickWeekOf(drafts)).toBeNull();
  });

  it('does not when a day’s hours are not its shift minus lunch', () => {
    const drafts = withDay(draftsFrom(defaultWorkSchedule()), 'monday', { hours: '6' });

    expect(quickWeekOf(drafts)).toBeNull();
  });

  it('does not when a day off still has times', () => {
    const drafts = withDay(draftsFrom(defaultWorkSchedule()), 'saturday', {
      startsAt: '08:00',
      endsAt: '12:00',
    });

    expect(quickWeekOf(drafts)).toBeNull();
  });

  it('does not when working days have hours but no shift', () => {
    const drafts = draftsFrom(defaultWorkSchedule()).map((draft) => ({
      ...draft,
      startsAt: '',
      endsAt: '',
      lunchStartsAt: '',
      lunchEndsAt: '',
    }));

    expect(quickWeekOf(drafts)).toBeNull();
  });

  it('reads a day without lunch as a shift with empty lunch boxes', () => {
    const drafts = draftsFrom(defaultWorkSchedule()).map((draft) =>
      draft.hours === '0'
        ? draft
        : {
            ...draft,
            hours: '6',
            startsAt: '08:00',
            endsAt: '14:00',
            lunchStartsAt: '',
            lunchEndsAt: '',
          },
    );

    expect(quickWeekOf(drafts)).toEqual({
      ...officeHours,
      endsAt: '14:00',
      lunchStartsAt: '',
      lunchEndsAt: '',
    });
  });
});

describe('the week a one-line week makes', () => {
  it('gives the chosen days the shared times and their shift minus lunch as hours', () => {
    const drafts = draftsFromQuickWeek({ ...officeHours, days: ['monday', 'saturday'] });

    expect(drafts.map((draft) => [draft.weekday, draft.hours])).toEqual([
      ['monday', '8'],
      ['tuesday', '0'],
      ['wednesday', '0'],
      ['thursday', '0'],
      ['friday', '0'],
      ['saturday', '8'],
      ['sunday', '0'],
    ]);
    expect(drafts[5]).toMatchObject({ startsAt: '08:00', lunchEndsAt: '13:00' });
    expect(drafts[1]).toMatchObject({
      startsAt: '',
      endsAt: '',
      lunchStartsAt: '',
      lunchEndsAt: '',
    });
  });

  it('saves the same week the default is', () => {
    expect(readWeek(draftsFromQuickWeek(officeHours)).days).toEqual(defaultWorkSchedule());
  });

  it('reads back to itself', () => {
    const halfDays = { ...officeHours, endsAt: '12:30', lunchStartsAt: '', lunchEndsAt: '' };

    expect(quickWeekOf(draftsFromQuickWeek(halfDays))).toEqual(halfDays);
  });

  it('counts a day as the shift minus lunch', () => {
    expect(quickDayMinutes(officeHours)).toBe(8 * 60);
    expect(quickDayMinutes({ ...officeHours, lunchStartsAt: '', lunchEndsAt: '' })).toBe(9 * 60);
    expect(quickDayMinutes({ ...officeHours, endsAt: '' })).toBeNull();
  });
});

describe('what is wrong with a one-line week', () => {
  it('nothing, for office hours or for no working day at all', () => {
    expect(quickWeekProblems(officeHours)).toEqual([]);
    expect(quickWeekProblems({ ...officeHours, days: [], startsAt: '', endsAt: '' })).toEqual([]);
  });

  it('a working day needs a shift', () => {
    expect(quickWeekProblems({ ...officeHours, startsAt: '', endsAt: '' })).toEqual([
      'shift_incomplete',
    ]);
  });

  it('uses the same rules as a single day', () => {
    expect(quickWeekProblems({ ...officeHours, endsAt: '07:00' })).toContain(
      'shift_ends_before_start',
    );
    expect(quickWeekProblems({ ...officeHours, lunchEndsAt: '' })).toEqual(['lunch_incomplete']);
    expect(
      quickWeekProblems({ ...officeHours, lunchStartsAt: '18:00', lunchEndsAt: '19:00' }),
    ).toEqual(['lunch_outside_shift']);
  });
});
