// The rows each sprint chart draws, from the API's answer, in hours or in tasks.
import type { BoardChartsResponse, ChartDayActualResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  burndownRows,
  burnupRows,
  churnRows,
  cycleRows,
  dayLabel,
  flowBands,
  flowRows,
} from './chartRows.js';

const none = { tasks: 0, minutes: 0 };

function actual(overrides: Partial<ChartDayActualResponse>): ChartDayActualResponse {
  return {
    scope: none,
    done: none,
    remaining: none,
    added: none,
    removed: none,
    byStage: [none, none, none],
    ...overrides,
  };
}

const charts: BoardChartsResponse = {
  defaultUnit: 'hours',
  taskCount: 2,
  tasksWithoutEstimate: 0,
  period: {
    startDay: '2026-11-02',
    endDay: '2026-11-04',
    today: '2026-11-03',
    startSource: 'task_dates',
    endSource: 'task_dates',
    isTrimmed: false,
  },
  stages: [
    { id: 'backlog', name: 'Backlog', timeBehaviour: 'not_counting' },
    { id: 'done', name: 'Entregue', timeBehaviour: 'done' },
  ],
  days: [
    {
      day: '2026-11-02',
      ideal: { tasks: 2, minutes: 180 },
      actual: actual({
        scope: { tasks: 2, minutes: 180 },
        remaining: { tasks: 2, minutes: 180 },
        byStage: [{ tasks: 2, minutes: 180 }, none, none],
      }),
    },
    {
      day: '2026-11-03',
      ideal: { tasks: 1, minutes: 90 },
      actual: actual({
        scope: { tasks: 2, minutes: 210 },
        done: { tasks: 1, minutes: 90 },
        remaining: { tasks: 1, minutes: 120 },
        added: { tasks: 0, minutes: 45 },
        removed: { tasks: 0, minutes: 15 },
        byStage: [{ tasks: 1, minutes: 120 }, { tasks: 1, minutes: 90 }, none],
      }),
    },
    { day: '2026-11-04', ideal: none, actual: null },
  ],
  cycleTimes: [
    {
      number: 7,
      title: 'Uma tarefa',
      startedAt: '2026-11-02T12:00:00.000Z',
      deliveredAt: '2026-11-03T18:00:00.000Z',
      deliveredDay: '2026-11-03',
      hours: 30,
      startedFrom: 'stage',
    },
  ],
  cycleTimeAverageHours: 30,
  deliveredWithoutStart: 0,
};

describe('sprint chart rows', () => {
  it('writes a day as day/month', () => {
    expect(dayLabel('2026-11-02')).toBe('02/11');
  });

  it('gives the burndown the ideal line on every day and the remaining work up to today', () => {
    expect(burndownRows(charts, 'hours')).toEqual([
      { day: '2026-11-02', label: '02/11', ideal: 3, remaining: 3 },
      { day: '2026-11-03', label: '03/11', ideal: 1.5, remaining: 2 },
      { day: '2026-11-04', label: '04/11', ideal: 0, remaining: null },
    ]);
    expect(burndownRows(charts, 'tasks').map((row) => row.remaining)).toEqual([2, 1, null]);
  });

  it('gives the burnup the work done and the whole scope', () => {
    expect(burnupRows(charts, 'hours')[1]).toMatchObject({ done: 1.5, scope: 3.5 });
  });

  it('draws removed work below the line in the scope churn', () => {
    expect(churnRows(charts, 'hours')[1]).toMatchObject({ added: 0.8, removed: -0.3 });
    expect(churnRows(charts, 'hours')[2]).toMatchObject({ added: null, removed: null });
  });

  it('stacks the columns with done work at the bottom and leaves out an empty unrecorded band', () => {
    const bands = flowBands(charts);

    expect(bands.map((band) => band.name)).toEqual(['Entregue', 'Backlog']);
    expect(flowRows(charts, 'tasks', bands)[1]).toMatchObject({ 'stage-0': 1, 'stage-1': 1 });
    expect(flowRows(charts, 'tasks', bands)[2]).toMatchObject({ 'stage-0': null, 'stage-1': null });
  });

  it('adds the unrecorded band on top when some imported task sat there', () => {
    const imported = structuredClone(charts);
    imported.days[0]!.actual!.byStage[2] = { tasks: 1, minutes: 0 };

    expect(flowBands(imported).at(-1)).toMatchObject({ key: 'stage-2', isUnrecorded: true });
  });

  it('gives each delivered task its cycle time in days', () => {
    expect(cycleRows(charts)).toEqual([
      {
        deliveredAt: Date.parse('2026-11-03T18:00:00.000Z'),
        days: 1.3,
        number: 7,
        title: 'Uma tarefa',
      },
    ]);
  });
});
