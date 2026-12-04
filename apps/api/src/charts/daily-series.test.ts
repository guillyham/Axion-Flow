// The daily series behind burndown, burnup, scope churn and cumulative flow: table tests for the
// cases a sprint goes through, and properties that must hold for any history.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays } from './calendar-days.js';
import { dailySeries, MAX_SHOWN_DAYS } from './daily-series.js';
import {
  UNRECORDED_STAGE,
  type ChartStage,
  type TaskChange,
  type TaskHistory,
} from './task-changes.js';

const TIME_ZONE = 'America/Sao_Paulo';

const stages: ChartStage[] = [
  { id: 'backlog', name: 'Backlog', timeBehaviour: 'not_counting' },
  { id: 'doing', name: 'Fazendo', timeBehaviour: 'counting' },
  { id: 'done', name: 'Entregue', timeBehaviour: 'done' },
];

/** Noon (or `hour`) of a day in São Paulo, which is three hours behind UTC in these dates. */
function at(day: string, hour = 12): Date {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + (hour + 3) * 3_600_000);
}

function placed(day: string, stageId: string | null, hour = 12): TaskChange {
  return { kind: 'placed', at: at(day, hour), stageId };
}

function estimated(day: string, estimateMinutes: number | null, hour = 12): TaskChange {
  return { kind: 'estimated', at: at(day, hour), estimateMinutes };
}

function task(number: number, ...changes: TaskChange[]): TaskHistory {
  return {
    taskId: `task-${number}`,
    number,
    title: `Tarefa ${number}`,
    changes,
    firstWorkedAt: null,
  };
}

function seriesOf(
  tasks: TaskHistory[],
  period: { startDay: string; endDay: string; today: string },
) {
  return dailySeries({
    stages,
    tasks,
    timeZone: TIME_ZONE,
    firstActivityDay: null,
    ...period,
  });
}

const sprint = { startDay: '2026-11-02', endDay: '2026-11-06', today: '2026-11-06' };

function day(result: ReturnType<typeof seriesOf>, which: string) {
  const found = result.days.find((candidate) => candidate.day === which);
  if (!found?.actual) throw new Error(`no actual values on ${which}`);
  return found.actual;
}

describe('daily series', () => {
  it('burns down a task’s hours on the day it is delivered', () => {
    const tasks = [
      task(1, placed('2026-11-02', 'backlog'), estimated('2026-11-02', 120)),
      task(
        2,
        placed('2026-11-02', 'backlog'),
        estimated('2026-11-02', 60),
        placed('2026-11-04', 'done'),
      ),
    ];

    const result = seriesOf(tasks, sprint);

    expect(day(result, '2026-11-03').remaining).toEqual({ tasks: 2, minutes: 180 });
    expect(day(result, '2026-11-04').remaining).toEqual({ tasks: 1, minutes: 120 });
    expect(day(result, '2026-11-04').done).toEqual({ tasks: 1, minutes: 60 });
  });

  it('counts a reopened task as remaining work again', () => {
    const tasks = [
      task(
        1,
        placed('2026-11-02', 'doing'),
        estimated('2026-11-02', 60),
        placed('2026-11-03', 'done'),
        placed('2026-11-05', 'doing'),
      ),
    ];

    const result = seriesOf(tasks, sprint);

    expect(day(result, '2026-11-04').done.tasks).toBe(1);
    expect(day(result, '2026-11-05').done.tasks).toBe(0);
    expect(day(result, '2026-11-05').remaining).toEqual({ tasks: 1, minutes: 60 });
  });

  it('places a task moved back and forth within a day in the column it ended the day in', () => {
    const tasks = [
      task(
        1,
        placed('2026-11-02', 'backlog'),
        placed('2026-11-03', 'doing', 9),
        placed('2026-11-03', 'done', 10),
        placed('2026-11-03', 'doing', 11),
      ),
    ];

    const result = seriesOf(tasks, sprint);

    expect(day(result, '2026-11-03').byStage.map((amount) => amount.tasks)).toEqual([0, 1, 0, 0]);
    expect(day(result, '2026-11-03').done.tasks).toBe(0);
  });

  it('shows an estimate change as hours added to or removed from the scope', () => {
    const tasks = [
      task(
        1,
        placed('2026-11-02', 'backlog'),
        estimated('2026-11-02', 60),
        estimated('2026-11-03', 180),
      ),
      task(
        2,
        placed('2026-11-02', 'backlog'),
        estimated('2026-11-02', 120),
        estimated('2026-11-04', 30),
      ),
    ];

    const result = seriesOf(tasks, sprint);

    expect(day(result, '2026-11-03').added).toEqual({ tasks: 0, minutes: 120 });
    expect(day(result, '2026-11-03').scope.minutes).toBe(300);
    expect(day(result, '2026-11-04').removed).toEqual({ tasks: 0, minutes: 90 });
    expect(day(result, '2026-11-04').scope.minutes).toBe(210);
  });

  it('shows a task added mid-sprint as added scope, outside the ideal line', () => {
    const tasks = [
      task(1, placed('2026-11-02', 'backlog'), estimated('2026-11-02', 60)),
      task(2, placed('2026-11-04', 'backlog'), estimated('2026-11-04', 90)),
    ];

    const result = seriesOf(tasks, sprint);

    expect(day(result, '2026-11-04').added).toEqual({ tasks: 1, minutes: 90 });
    expect(day(result, '2026-11-04').scope).toEqual({ tasks: 2, minutes: 150 });
    expect(result.days[0]!.ideal).toEqual({ tasks: 1, minutes: 60 });
  });

  it('removes a task from the scope when it moves to another board or is deleted', () => {
    const tasks = [
      task(
        1,
        placed('2026-11-02', 'backlog'),
        estimated('2026-11-02', 60),
        placed('2026-11-03', null),
      ),
      task(2, placed('2026-11-02', 'doing'), placed('2026-11-05', null)),
    ];

    const result = seriesOf(tasks, sprint);

    expect(day(result, '2026-11-03').removed).toEqual({ tasks: 1, minutes: 60 });
    expect(day(result, '2026-11-05').removed).toEqual({ tasks: 1, minutes: 0 });
    expect(day(result, '2026-11-05').scope.tasks).toBe(0);
  });

  it('counts no churn on the first day: what is there then is the committed work', () => {
    const tasks = [task(1, placed('2026-11-02', 'backlog'), estimated('2026-11-02', 60))];

    const result = seriesOf(tasks, sprint);

    expect(day(result, '2026-11-02').added).toEqual({ tasks: 0, minutes: 0 });
  });

  it('draws the ideal line from the first day’s remaining work evenly down to zero', () => {
    const tasks = [1, 2, 3, 4].map((number) =>
      task(number, placed('2026-11-02', 'backlog'), estimated('2026-11-02', 60)),
    );

    const result = seriesOf(tasks, { ...sprint, endDay: '2026-11-06' });

    expect(result.days.map((shown) => shown.ideal!.tasks)).toEqual([4, 3, 2, 1, 0]);
    expect(result.days.map((shown) => shown.ideal!.minutes)).toEqual([240, 180, 120, 60, 0]);
  });

  it('starts the ideal line on the first day with work when the sprint starts before any task', () => {
    const tasks = [1, 2].map((number) => task(number, placed('2026-11-04', 'backlog')));

    const result = dailySeries({
      stages,
      tasks,
      timeZone: TIME_ZONE,
      ...sprint,
      firstActivityDay: '2026-11-04',
    });

    expect(result.days.map((shown) => shown.ideal?.tasks ?? null)).toEqual([null, null, 2, 1, 0]);
  });

  it('has the ideal line but no actual values on the days still to come', () => {
    const tasks = [task(1, placed('2026-11-02', 'backlog'))];

    const result = seriesOf(tasks, { ...sprint, today: '2026-11-04' });

    expect(result.days.map((shown) => shown.actual === null)).toEqual([
      false,
      false,
      false,
      true,
      true,
    ]);
    expect(result.days.at(-1)!.ideal!.tasks).toBe(0);
  });

  it('covers only the sprint’s days, even while work goes on after its end', () => {
    const tasks = [task(1, placed('2026-11-02', 'backlog'), placed('2026-11-09', 'done'))];

    const result = seriesOf(tasks, { ...sprint, today: '2026-11-20' });

    expect(result.days.map((shown) => shown.day)).toEqual([
      '2026-11-02',
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
    ]);
    expect(day(result, '2026-11-06').done.tasks).toBe(0);
  });

  it('leaves out the tasks finished before the sprint started and those that came after it', () => {
    const tasks = [
      task(1, placed('2026-10-01', 'backlog'), placed('2026-10-20', 'done')),
      task(2, placed('2026-10-01', 'backlog'), placed('2026-11-03', 'done')),
      task(3, placed('2026-11-10', 'backlog')),
    ];

    const result = seriesOf(tasks, { ...sprint, today: '2026-11-20' });

    expect(day(result, '2026-11-02').scope.tasks).toBe(1);
    expect(day(result, '2026-11-06').done.tasks).toBe(1);
    expect(result.taskCount).toBe(1);
  });

  it('stacks the cumulative flow by column in board order, unrecorded columns last', () => {
    const tasks = [
      task(1, placed('2026-11-02', 'backlog')),
      task(2, placed('2026-11-02', 'doing')),
      task(3, placed('2026-11-02', UNRECORDED_STAGE), placed('2026-11-04', 'done')),
    ];

    const result = seriesOf(tasks, sprint);

    expect(day(result, '2026-11-03').byStage.map((amount) => amount.tasks)).toEqual([1, 1, 0, 1]);
    expect(day(result, '2026-11-04').byStage.map((amount) => amount.tasks)).toEqual([1, 1, 1, 0]);
  });

  it('counts the tasks of the period and those without an estimate', () => {
    const tasks = [
      task(1, placed('2026-11-02', 'backlog'), estimated('2026-11-02', 60)),
      task(2, placed('2026-11-03', 'backlog')),
      task(3, placed('2026-10-01', 'backlog'), placed('2026-10-02', null)),
    ];

    const result = seriesOf(tasks, sprint);

    expect(result.taskCount).toBe(2);
    expect(result.tasksWithoutEstimate).toBe(1);
  });

  it('shows only the last days of a very long period, ideal line still from its start', () => {
    const tasks = [task(1, placed('2024-01-01', 'backlog'))];
    const startDay = '2024-01-01';
    const today = addDays(startDay, MAX_SHOWN_DAYS + 50);

    const result = seriesOf(tasks, { startDay, endDay: today, today });

    expect(result.isTrimmed).toBe(true);
    expect(result.days).toHaveLength(MAX_SHOWN_DAYS);
    expect(result.days.at(-1)!.day).toBe(today);
    expect(result.days.at(-1)!.ideal!.tasks).toBe(0);
    expect(result.days[0]!.ideal!.tasks).toBeLessThan(1);
  });
});

describe('daily series, for any history', () => {
  const sprintDays = [
    '2026-11-01',
    '2026-11-02',
    '2026-11-03',
    '2026-11-04',
    '2026-11-05',
    '2026-11-06',
  ];
  const change = fc.oneof(
    fc.record({
      kind: fc.constant('placed' as const),
      day: fc.constantFrom(...sprintDays),
      hour: fc.integer({ min: 0, max: 23 }),
      stageId: fc.constantFrom('backlog', 'doing', 'done', UNRECORDED_STAGE, null),
    }),
    fc.record({
      kind: fc.constant('estimated' as const),
      day: fc.constantFrom(...sprintDays),
      hour: fc.integer({ min: 0, max: 23 }),
      estimateMinutes: fc.option(fc.integer({ min: 1, max: 2_000 })),
    }),
  );
  const histories = fc
    .array(fc.array(change, { maxLength: 12 }), { maxLength: 8 })
    .map((tasks) =>
      tasks.map((changes, index) =>
        task(
          index + 1,
          ...changes
            .map((item): TaskChange =>
              item.kind === 'placed'
                ? placed(item.day, item.stageId, item.hour)
                : estimated(item.day, item.estimateMinutes, item.hour),
            )
            .sort((first, second) => first.at.getTime() - second.at.getTime()),
        ),
      ),
    );

  it('splits the scope into done and remaining, and into its columns', () => {
    fc.assert(
      fc.property(histories, (tasks) => {
        for (const shown of seriesOf(tasks, sprint).days) {
          const actual = shown.actual!;
          for (const unit of ['tasks', 'minutes'] as const) {
            expect(actual.done[unit] + actual.remaining[unit]).toBe(actual.scope[unit]);
            const inColumns = actual.byStage.reduce((sum, amount) => sum + amount[unit], 0);
            expect(inColumns).toBe(actual.scope[unit]);
            expect(actual.remaining[unit]).toBeGreaterThanOrEqual(0);
          }
        }
      }),
    );
  });

  it('changes the scope from one day to the next by exactly what was added minus removed', () => {
    fc.assert(
      fc.property(histories, (tasks) => {
        const days = seriesOf(tasks, sprint).days;
        for (let index = 1; index < days.length; index += 1) {
          const before = days[index - 1]!.actual!;
          const after = days[index]!.actual!;
          for (const unit of ['tasks', 'minutes'] as const) {
            expect(after.scope[unit] - before.scope[unit]).toBe(
              after.added[unit] - after.removed[unit],
            );
          }
        }
      }),
    );
  });

  it('never draws the ideal line above the first day’s remaining work or below zero', () => {
    fc.assert(
      fc.property(histories, (tasks) => {
        const days = seriesOf(tasks, sprint).days;
        const committed = days[0]!.actual!.remaining;
        for (const shown of days) {
          expect(shown.ideal!.tasks).toBeLessThanOrEqual(committed.tasks);
          expect(shown.ideal!.tasks).toBeGreaterThanOrEqual(0);
        }
      }),
    );
  });
});
