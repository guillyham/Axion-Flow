// Cycle time: from first entering a working column to delivery, per delivered task.
import { describe, expect, it } from 'vitest';
import { cycleTimes } from './cycle-times.js';
import type { ChartStage, TaskChange, TaskHistory } from './task-changes.js';

const TIME_ZONE = 'America/Sao_Paulo';

const stages: ChartStage[] = [
  { id: 'backlog', name: 'Backlog', timeBehaviour: 'not_counting' },
  { id: 'doing', name: 'Fazendo', timeBehaviour: 'counting' },
  { id: 'review', name: 'Revisão', timeBehaviour: 'paused' },
  { id: 'done', name: 'Entregue', timeBehaviour: 'done' },
];

function placed(iso: string, stageId: string | null): TaskChange {
  return { kind: 'placed', at: new Date(iso), stageId };
}

function task(
  number: number,
  changes: TaskChange[],
  firstWorkedAt: Date | null = null,
): TaskHistory {
  return { taskId: `task-${number}`, number, title: `Tarefa ${number}`, changes, firstWorkedAt };
}

function cycleOf(tasks: TaskHistory[], firstDay = '2026-11-01', lastDay = '2026-11-30') {
  return cycleTimes({ stages, tasks, timeZone: TIME_ZONE, firstDay, lastDay });
}

describe('cycle times', () => {
  it('runs from the first entry into a working column to the delivery', () => {
    const tasks = [
      task(1, [
        placed('2026-11-02T12:00:00Z', 'backlog'),
        placed('2026-11-03T12:00:00Z', 'doing'),
        placed('2026-11-04T00:00:00Z', 'review'),
        placed('2026-11-04T12:00:00Z', 'done'),
      ]),
    ];

    const result = cycleOf(tasks);

    expect(result.cycleTimes).toEqual([
      {
        number: 1,
        title: 'Tarefa 1',
        startedAt: '2026-11-03T12:00:00.000Z',
        deliveredAt: '2026-11-04T12:00:00.000Z',
        deliveredDay: '2026-11-04',
        hours: 24,
        startedFrom: 'stage',
      },
    ]);
    expect(result.averageHours).toBe(24);
  });

  it('ends a reopened task’s cycle at its last delivery, still from its first start', () => {
    const tasks = [
      task(1, [
        placed('2026-11-02T12:00:00Z', 'doing'),
        placed('2026-11-03T12:00:00Z', 'done'),
        placed('2026-11-04T12:00:00Z', 'doing'),
        placed('2026-11-05T12:00:00Z', 'done'),
      ]),
    ];

    expect(cycleOf(tasks).cycleTimes[0]!.hours).toBe(72);
  });

  it('starts from the first recorded time when the task never sat in a working column here', () => {
    const tasks = [
      task(
        1,
        [placed('2026-11-02T12:00:00Z', 'backlog'), placed('2026-11-05T12:00:00Z', 'done')],
        new Date('2026-11-04T12:00:00Z'),
      ),
    ];

    const [cycle] = cycleOf(tasks).cycleTimes;

    expect(cycle!.startedFrom).toBe('time_entry');
    expect(cycle!.hours).toBe(24);
  });

  it('leaves out, and counts, a delivered task with nothing saying when work began', () => {
    const tasks = [
      task(1, [placed('2026-11-02T12:00:00Z', 'backlog'), placed('2026-11-05T12:00:00Z', 'done')]),
    ];

    const result = cycleOf(tasks);

    expect(result.cycleTimes).toEqual([]);
    expect(result.deliveredWithoutStart).toBe(1);
    expect(result.averageHours).toBeNull();
  });

  it('only lists tasks still delivered on the board, delivered within the shown days', () => {
    const tasks = [
      task(1, [
        placed('2026-11-02T12:00:00Z', 'doing'),
        placed('2026-11-03T12:00:00Z', 'done'),
        placed('2026-11-04T12:00:00Z', 'doing'),
      ]),
      task(2, [
        placed('2026-11-02T12:00:00Z', 'doing'),
        placed('2026-11-03T12:00:00Z', 'done'),
        placed('2026-11-04T12:00:00Z', null),
      ]),
      task(3, [placed('2026-10-02T12:00:00Z', 'doing'), placed('2026-10-03T12:00:00Z', 'done')]),
      task(4, [placed('2026-11-02T12:00:00Z', 'doing'), placed('2026-11-06T12:00:00Z', 'done')]),
    ];

    const result = cycleOf(tasks);

    expect(result.cycleTimes.map((cycle) => cycle.number)).toEqual([4]);
  });

  it('averages the cycle times of the listed tasks', () => {
    const tasks = [
      task(1, [placed('2026-11-02T12:00:00Z', 'doing'), placed('2026-11-03T12:00:00Z', 'done')]),
      task(2, [placed('2026-11-02T12:00:00Z', 'doing'), placed('2026-11-04T12:00:00Z', 'done')]),
    ];

    expect(cycleOf(tasks).averageHours).toBe(36);
  });
});
