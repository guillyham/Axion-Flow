// The sprint's first and last day: the board's own dates when it has them, else read from its
// tasks, and each end says where it came from.
import { describe, expect, it } from 'vitest';
import { sprintPeriod, type SprintPeriodInput } from './sprint-period.js';

/** A board without dates of its own, whose tasks have none either, with open work. */
const board: SprintPeriodInput = {
  boardStartDay: null,
  boardEndDay: null,
  desiredStartDays: [],
  desiredDueDays: [],
  workStartDays: [],
  firstActivityDay: '2026-11-01',
  lastDeliveryDay: null,
  lockedDay: null,
  hasOpenTasks: true,
  today: '2026-11-20',
};

describe('sprint period', () => {
  it('uses the dates set on the board, before anything the tasks say', () => {
    const period = sprintPeriod({
      ...board,
      boardStartDay: '2026-11-03',
      boardEndDay: '2026-11-14',
      desiredStartDays: ['2026-11-02'],
      workStartDays: ['2026-11-01'],
    });

    expect(period).toEqual({
      startDay: '2026-11-03',
      endDay: '2026-11-14',
      startSource: 'board',
      endSource: 'board',
    });
  });

  it('infers the end of a board that has only its start date', () => {
    const period = sprintPeriod({ ...board, boardStartDay: '2026-11-03' });

    expect(period).toMatchObject({
      startSource: 'board',
      endDay: '2026-11-20',
      endSource: 'today',
    });
  });

  it('runs from the tasks’ most common desired start day to their most common due day', () => {
    const period = sprintPeriod({
      ...board,
      desiredStartDays: ['2026-11-02', '2026-11-02', '2026-10-01'],
      desiredDueDays: ['2026-11-13', '2026-11-13', '2026-12-20'],
      today: '2026-11-08',
    });

    expect(period).toEqual({
      startDay: '2026-11-02',
      endDay: '2026-11-13',
      startSource: 'task_dates',
      endSource: 'task_dates',
    });
  });

  it('takes the earliest start and the latest due day when no day is more common', () => {
    const period = sprintPeriod({
      ...board,
      desiredStartDays: ['2026-11-03', '2026-11-02'],
      desiredDueDays: ['2026-11-12', '2026-11-13'],
      today: '2026-11-08',
    });

    expect([period.startDay, period.endDay]).toEqual(['2026-11-02', '2026-11-13']);
  });

  it('without dates, starts when work on the board’s tasks first started', () => {
    const period = sprintPeriod({
      ...board,
      workStartDays: ['2026-11-05', '2026-11-03', '2026-11-04'],
    });

    expect([period.startDay, period.startSource]).toEqual(['2026-11-03', 'work_started']);
  });

  it('leaves out the few tasks whose work started long before the rest, moved in from older sprints', () => {
    // Sprint 161: of 1 889 tasks, a handful were started months before the sprint.
    const outliers = ['2025-05-28', '2025-06-10', '2025-09-02'];
    const sprint = Array.from({ length: 200 }, (_, index) =>
      index < 100 ? '2025-11-03' : '2025-12-01',
    );

    const period = sprintPeriod({ ...board, workStartDays: [...outliers, ...sprint] });

    expect(period.startDay).toBe('2025-11-03');
  });

  it('without any work started, starts on the first activity', () => {
    const period = sprintPeriod(board);

    expect([period.startDay, period.startSource]).toEqual(['2026-11-01', 'first_activity']);
  });

  it('while tasks are open on an unlocked board, ends today', () => {
    const period = sprintPeriod({ ...board, lastDeliveryDay: '2026-11-10' });

    expect([period.endDay, period.endSource]).toEqual(['2026-11-20', 'today']);
  });

  it('ends on the last delivery once every task is finished', () => {
    const period = sprintPeriod({ ...board, lastDeliveryDay: '2026-11-10', hasOpenTasks: false });

    expect([period.endDay, period.endSource]).toEqual(['2026-11-10', 'last_delivery']);
  });

  it('ends when the board was locked, or on a later delivery, while tasks are still open', () => {
    const locked = sprintPeriod({
      ...board,
      lockedDay: '2026-11-14',
      lastDeliveryDay: '2026-11-10',
    });
    const deliveredAfter = sprintPeriod({
      ...board,
      lockedDay: '2026-11-14',
      lastDeliveryDay: '2026-11-17',
    });

    expect([locked.endDay, locked.endSource]).toEqual(['2026-11-14', 'locked']);
    expect([deliveredAfter.endDay, deliveredAfter.endSource]).toEqual(['2026-11-17', 'locked']);
  });

  it('ignores a due day before the start day', () => {
    const period = sprintPeriod({
      ...board,
      desiredStartDays: ['2026-11-05'],
      desiredDueDays: ['2026-11-01'],
    });

    expect([period.endDay, period.endSource]).toEqual(['2026-11-20', 'today']);
  });

  it('is just today for a board that never had a task', () => {
    const period = sprintPeriod({ ...board, firstActivityDay: null, hasOpenTasks: false });

    expect([period.startDay, period.endDay]).toEqual(['2026-11-20', '2026-11-20']);
  });
});
