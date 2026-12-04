import type { TaskResponse, TasksTimeResponse } from '@rr/shared';
import { describe, expect, test } from 'vitest';
import { taskTimesFrom } from './taskTimes.js';

const NOW = Date.parse('2026-11-29T12:00:00.000Z');

function task(number: number, fields: Partial<TaskResponse> = {}): TaskResponse {
  return {
    number,
    boardId: 'BOARD',
    estimateMinutes: 720,
    isOngoing: false,
    ...fields,
  } as TaskResponse;
}

const answer: TasksTimeResponse = {
  items: [
    { taskNumber: 1, workedSeconds: 180, running: [] },
    {
      taskNumber: 2,
      workedSeconds: 180,
      running: [{ userId: 'ANA', userName: 'Ana', startedAt: '2026-11-29T11:59:50.000Z' }],
    },
  ],
} as TasksTimeResponse;

describe('taskTimesFrom', () => {
  test('gives each task in the list its time, with its estimate', () => {
    const times = taskTimesFrom([task(1)], answer, NOW);

    expect(times.get(1)).toEqual({
      taskNumber: 1,
      workedSeconds: 180,
      estimateMinutes: 720,
      isContinuous: false,
      isCounting: false,
    });
  });

  // Regression: Eu's clock started at 0:00:00 on play; it carries on from the task's total.
  test('a running task counts on from its earlier total', () => {
    const times = taskTimesFrom([task(2)], answer, NOW);

    expect(times.get(2)?.workedSeconds).toBe(190);
  });

  test('a task with no time yet counts zero, and an ongoing one is continuous', () => {
    const times = taskTimesFrom([task(3, { isOngoing: true, estimateMinutes: null })], answer, NOW);

    expect(times.get(3)).toMatchObject({ workedSeconds: 0, isContinuous: true });
  });

  test('before the answer arrives no task has a time yet', () => {
    expect(taskTimesFrom([task(1)], undefined, NOW).has(1)).toBe(false);
  });
});
