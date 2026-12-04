// The capacity load rule, one case per kind of task the owner asked about (2026-12-03).
import {
  overlapOf,
  periodShare,
  remainingMinutes,
  sprintTaskLoad,
  taskLoadMinutes,
  weekTaskLoad,
} from './capacity-load.js';
import { sprintCapacityMinutes } from './sprint-capacity.js';

const open = { isOpen: true, workedMinutes: 0, workedInPeriodMinutes: 0 };

test('an open task carries its whole estimate before anyone works on it', () => {
  expect(taskLoadMinutes({ ...open, estimateMinutes: 600 })).toBe(600);
});

test('an open task carries the time worked in the period plus what is left', () => {
  expect(
    taskLoadMinutes({
      estimateMinutes: 600,
      isOpen: true,
      workedMinutes: 120,
      workedInPeriodMinutes: 120,
    }),
  ).toBe(600);
});

test('time worked before the period shortens what is left without counting itself', () => {
  expect(
    taskLoadMinutes({
      estimateMinutes: 600,
      isOpen: true,
      workedMinutes: 200,
      workedInPeriodMinutes: 0,
    }),
  ).toBe(400);
});

test('a delivered task counts only its time in the period, so old history counts nothing', () => {
  const delivered = { estimateMinutes: 300, isOpen: false, workedMinutes: 240 };
  expect(taskLoadMinutes({ ...delivered, workedInPeriodMinutes: 240 })).toBe(240);
  expect(taskLoadMinutes({ ...delivered, workedInPeriodMinutes: 0 })).toBe(0);
});

test('an ongoing task has no remainder and counts its time in the period', () => {
  expect(
    taskLoadMinutes({
      ...open,
      estimateMinutes: null,
      workedMinutes: 60,
      workedInPeriodMinutes: 60,
    }),
  ).toBe(60);
});

test('work past the estimate counts in full and leaves nothing', () => {
  expect(remainingMinutes({ estimateMinutes: 60, isOpen: true, workedMinutes: 90 })).toBe(0);
  expect(
    taskLoadMinutes({
      estimateMinutes: 60,
      isOpen: true,
      workedMinutes: 90,
      workedInPeriodMinutes: 90,
    }),
  ).toBe(90);
});

test('another sprint’s task counts its remainder by the share, rounded to whole minutes', () => {
  expect(taskLoadMinutes({ ...open, estimateMinutes: 600, share: 0.5 })).toBe(300);
  expect(taskLoadMinutes({ ...open, estimateMinutes: 100, share: 1 / 3 })).toBe(33);
});

test('periods overlap on the days both hold, or not at all', () => {
  const sprint = { startsOn: '2026-11-02', endsOn: '2026-11-13' };
  expect(overlapOf(sprint, { startsOn: '2026-11-09', endsOn: '2026-11-20' })).toEqual({
    startsOn: '2026-11-09',
    endsOn: '2026-11-13',
  });
  expect(overlapOf(sprint, { startsOn: '2026-11-14', endsOn: '2026-11-20' })).toBeNull();
});

test('the share follows working time: half the working days of the other sprint is a half', () => {
  const workingMinutes = (days: { startsOn: string; endsOn: string }) =>
    sprintCapacityMinutes(days) ?? 0;
  const sprint = { startsOn: '2026-11-02', endsOn: '2026-11-13' };
  expect(
    periodShare({ startsOn: '2026-11-09', endsOn: '2026-11-20' }, sprint, workingMinutes),
  ).toBe(0.5);
  // A sprint that starts after this one ends takes no share.
  expect(
    periodShare({ startsOn: '2026-11-14', endsOn: '2026-11-20' }, sprint, workingMinutes),
  ).toBe(0);
  expect(periodShare(sprint, sprint, workingMinutes)).toBe(1);
});

test('without any working time in the other sprint, calendar days decide the share', () => {
  const share = periodShare(
    { startsOn: '2026-11-09', endsOn: '2026-11-12' },
    { startsOn: '2026-11-02', endsOn: '2026-11-10' },
    () => 0,
  );
  expect(share).toBe(0.5);
});

// Worked and remaining per task (owner, 2026-12-03: "the consumed and remaining need to be very
// clear"): the parts behind each task's hours in the Capacidade dialog.
describe('a sprint task splits into worked and still to do', () => {
  test('an open task: worked so far, what is left of the estimate, and both in the period', () => {
    expect(
      sprintTaskLoad({
        estimateMinutes: 720,
        isOpen: true,
        workedMinutes: 300,
        workedInPeriodMinutes: 300,
      }),
    ).toEqual({
      workedMinutes: 300,
      remainingMinutes: 420,
      isOverEstimate: false,
      allocatedMinutes: 720,
      allocatedWorkedMinutes: 300,
      allocatedRemainingMinutes: 420,
    });
  });

  test('time worked before the period is worked but takes nothing from the period', () => {
    expect(
      sprintTaskLoad({
        estimateMinutes: 600,
        isOpen: true,
        workedMinutes: 200,
        workedInPeriodMinutes: 50,
      }),
    ).toMatchObject({
      workedMinutes: 200,
      remainingMinutes: 400,
      allocatedMinutes: 450,
      allocatedWorkedMinutes: 50,
      allocatedRemainingMinutes: 400,
    });
  });

  test('worked past the estimate is flagged, leaves nothing and counts its time in full', () => {
    expect(
      sprintTaskLoad({
        estimateMinutes: 720,
        isOpen: true,
        workedMinutes: 840,
        workedInPeriodMinutes: 840,
      }),
    ).toEqual({
      workedMinutes: 840,
      remainingMinutes: 0,
      isOverEstimate: true,
      allocatedMinutes: 840,
      allocatedWorkedMinutes: 840,
      allocatedRemainingMinutes: 0,
    });
  });

  test('a task without an estimate has no remainder at all, not zero', () => {
    expect(
      sprintTaskLoad({
        estimateMinutes: null,
        isOpen: true,
        workedMinutes: 90,
        workedInPeriodMinutes: 60,
      }),
    ).toEqual({
      workedMinutes: 90,
      remainingMinutes: null,
      isOverEstimate: false,
      allocatedMinutes: 60,
      allocatedWorkedMinutes: 60,
      allocatedRemainingMinutes: 0,
    });
  });

  test('a delivered task has nothing left, even under its estimate', () => {
    expect(
      sprintTaskLoad({
        estimateMinutes: 300,
        isOpen: false,
        workedMinutes: 240,
        workedInPeriodMinutes: 240,
      }),
    ).toMatchObject({ remainingMinutes: 0, isOverEstimate: false, allocatedMinutes: 240 });
  });

  test('another sprint’s task keeps its whole remainder but counts only its share here', () => {
    expect(
      sprintTaskLoad({
        estimateMinutes: 600,
        isOpen: true,
        workedMinutes: 0,
        workedInPeriodMinutes: 0,
        share: 0.5,
      }),
    ).toMatchObject({
      remainingMinutes: 600,
      allocatedMinutes: 300,
      allocatedWorkedMinutes: 0,
      allocatedRemainingMinutes: 300,
    });
  });

  test('worked seconds that are not whole minutes come out rounded', () => {
    expect(
      sprintTaskLoad({
        estimateMinutes: 60,
        isOpen: true,
        workedMinutes: 20.5,
        workedInPeriodMinutes: 21,
      }),
    ).toMatchObject({ workedMinutes: 21, remainingMinutes: 40 });
  });
});

describe('a week task keeps its whole estimate and shows how much of it is done', () => {
  test('worked time fills the estimate and the rest is still to do', () => {
    expect(weekTaskLoad({ estimateMinutes: 720, workedMinutes: 300 })).toEqual({
      workedMinutes: 300,
      remainingMinutes: 420,
      isOverEstimate: false,
      allocatedMinutes: 720,
      allocatedWorkedMinutes: 300,
      allocatedRemainingMinutes: 420,
    });
  });

  test('worked past the estimate is flagged and the week still counts only the estimate', () => {
    expect(weekTaskLoad({ estimateMinutes: 720, workedMinutes: 840 })).toEqual({
      workedMinutes: 840,
      remainingMinutes: 0,
      isOverEstimate: true,
      allocatedMinutes: 720,
      allocatedWorkedMinutes: 720,
      allocatedRemainingMinutes: 0,
    });
  });

  test('a task nobody worked on is all still to do', () => {
    expect(weekTaskLoad({ estimateMinutes: 120, workedMinutes: 0 })).toMatchObject({
      allocatedWorkedMinutes: 0,
      allocatedRemainingMinutes: 120,
    });
  });
});
