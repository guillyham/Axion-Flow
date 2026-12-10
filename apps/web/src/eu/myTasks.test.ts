import type { StageResponse, TaskResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  deliveredDayOf,
  dueOf,
  isDelivered,
  isLate,
  listOrderOf,
  sortTasks,
  usualSortDirection,
} from './myTasks.js';

function task(number: number, changes: Partial<TaskResponse> = {}): TaskResponse {
  return {
    id: `t${number}`,
    number,
    title: `Tarefa ${number}`,
    boardId: 'b1',
    stageId: 's1',
    position: 'a',
    enteredStageAt: '2026-11-01T12:00:00.000Z',
    projectId: null,
    typeId: null,
    desiredStartAt: null,
    desiredDueAt: null,
    isUrgent: false,
    isClosed: false,
    createdBy: null,
    createdAt: '2026-11-01T12:00:00.000Z',
    updatedAt: '2026-11-01T12:00:00.000Z',
    description: null,
    assignees: [],
    createdFrom: null,
    chain: { main: null, followups: [], isEnabled: true },
    commentCount: 0,
    estimateMinutes: null,
    isOngoing: false,
    boardName: 'Sprint 150',
    canOpenBoard: true,
    stageName: 'Backlog',
    canEdit: true,
    canDelete: true,
    isLocked: false,
    tags: [],
    ...changes,
  };
}

describe('isDelivered', () => {
  // Regression: "Entregar" moves a task into a done stage and leaves isClosed false, so the
  // delivered task stayed in "Abertas".
  it('a task in a done stage is delivered even though it is not closed', () => {
    const deliveredStageIds = new Set(['entregue']);
    expect(isDelivered(task(11, { stageId: 'entregue' }), deliveredStageIds)).toBe(true);
    expect(isDelivered(task(10, { isClosed: true }), deliveredStageIds)).toBe(true);
    expect(isDelivered(task(10), deliveredStageIds)).toBe(false);
  });
});

describe('sortTasks', () => {
  const tasks = [
    task(1, { desiredDueAt: '2026-12-05T12:00:00.000Z', createdAt: '2026-11-03T12:00:00.000Z' }),
    task(2, { desiredDueAt: null, updatedAt: '2026-11-20T12:00:00.000Z' }),
    task(3, { desiredDueAt: '2026-11-30T12:00:00.000Z', createdAt: '2026-11-05T12:00:00.000Z' }),
  ];

  it('by priority: my own order first, then the rest by due date', () => {
    expect(sortTasks(tasks, 'priority', [2]).map((t) => t.number)).toEqual([2, 3, 1]);
  });

  it('by priority: the task whose play is running comes first, before my own order', () => {
    expect(sortTasks(tasks, 'priority', [2, 3, 1], 1).map((t) => t.number)).toEqual([1, 2, 3]);
  });

  it('by priority: a running task that is not in the list changes nothing', () => {
    expect(sortTasks(tasks, 'priority', [2], 99).map((t) => t.number)).toEqual([2, 3, 1]);
  });

  it('the other orders ignore the running task', () => {
    expect(sortTasks(tasks, 'due', [], 2).map((t) => t.number)).toEqual([3, 1, 2]);
  });

  it('by due date: soonest first, tasks without one last', () => {
    expect(sortTasks(tasks, 'due', []).map((t) => t.number)).toEqual([3, 1, 2]);
  });

  // "Por etapa" (owner request 2026-12-10): the server sends the tasks grouped by stage; each
  // group keeps its place, and inside it the person's own order leads, as in "Por prioridade".
  describe('by stage', () => {
    const grouped = [
      task(11, { stageId: 'backlog', desiredDueAt: '2026-12-01T12:00:00.000Z' }),
      task(12, { stageId: 'backlog', desiredDueAt: '2026-12-02T12:00:00.000Z' }),
      task(13, { stageId: 'backlog', desiredDueAt: null }),
      task(21, { stageId: 'doing', desiredDueAt: '2026-11-20T12:00:00.000Z' }),
      task(22, { stageId: 'doing', desiredDueAt: null }),
    ];
    const numbers = (sorted: { number: number }[]) => sorted.map((each) => each.number);

    it('keeps the groups in the server’s order and each group by due date', () => {
      expect(numbers(sortTasks(grouped, 'stage', []))).toEqual([11, 12, 13, 21, 22]);
    });

    it('puts my own order first inside each group, never moving a task out of its stage', () => {
      expect(numbers(sortTasks(grouped, 'stage', [22, 13]))).toEqual([13, 11, 12, 22, 21]);
    });

    it('the task whose play runs leads its own stage, not the whole list', () => {
      expect(numbers(sortTasks(grouped, 'stage', [12], 22))).toEqual([12, 11, 13, 22, 21]);
    });

    it('asks the server for the stage order, and runs one way only', () => {
      expect(listOrderOf('stage', 'open')).toBe('stage');
      expect(listOrderOf('stage', 'delivered')).toBe('stage');
      expect(usualSortDirection('stage')).toBe('asc');
    });
  });

  it('most recent and latest news keep the server’s order (the rows carry no such dates)', () => {
    expect(sortTasks(tasks, 'recent', []).map((t) => t.number)).toEqual([1, 2, 3]);
    expect(sortTasks(tasks, 'news', []).map((t) => t.number)).toEqual([1, 2, 3]);
  });
});

describe('due dates', () => {
  const today = '2026-11-28';
  const delivered = new Set(['entregue']);

  it('a task due before today and still open is late', () => {
    expect(isLate(task(1, { desiredDueAt: '2026-11-27T15:00:00.000Z' }), today, delivered)).toBe(
      true,
    );
    expect(isLate(task(1, { desiredDueAt: '2026-11-28T15:00:00.000Z' }), today, delivered)).toBe(
      false,
    );
    const done = task(1, { desiredDueAt: '2026-11-20T15:00:00.000Z', stageId: 'entregue' });
    expect(isLate(done, today, delivered)).toBe(false);
  });

  it('says yesterday, today and tomorrow by name, and other days as dd/mm/aa', () => {
    const due = (iso: string) => dueOf(task(1, { desiredDueAt: iso }), today, delivered);
    expect(due('2026-11-27T15:00:00.000Z')).toEqual({ late: true, day: 'yesterday' });
    expect(due('2026-11-28T15:00:00.000Z')).toEqual({ late: false, day: 'today' });
    expect(due('2026-11-29T15:00:00.000Z')).toEqual({ late: false, day: 'tomorrow' });
    expect(due('2026-12-05T15:00:00.000Z')).toEqual({ late: false, day: '05/12/26' });
    expect(due('2025-12-01T15:00:00.000Z')).toEqual({ late: true, day: '01/12/25' });
    expect(dueOf(task(1), today, delivered)).toBeNull();
  });
});

describe('usualSortDirection', () => {
  it('runs every order newest first, but Por prioridade from the top of their own list', () => {
    expect(usualSortDirection('due')).toBe('desc');
    expect(usualSortDirection('priority')).toBe('asc');
    expect(usualSortDirection('recent')).toBe('desc');
    expect(usualSortDirection('news')).toBe('desc');
  });
});

// Eu › Entregues: ENTREGA is the day the task was delivered (Runrun.it's "Data de entrega"), not
// the day it was due, and "Data de entrega" sorts by it (owner, 2026-12-09).
describe('delivered tasks', () => {
  const stages = [
    { id: 'working', timeBehaviour: 'counting', isAborted: false },
    { id: 'delivered', timeBehaviour: 'done', isAborted: false },
    { id: 'aborted', timeBehaviour: 'done', isAborted: true },
  ] as StageResponse[];
  const deliveredOn = new Date(2026, 11, 3, 16, 2).toISOString();

  it('a task in a delivery stage reads the day it entered it', () => {
    const delivered = task(1, { stageId: 'delivered', enteredStageAt: deliveredOn });
    expect(deliveredDayOf(delivered, stages)).toBe('03/12/26');
  });

  it('a task still open has no delivery day', () => {
    expect(deliveredDayOf(task(1, { stageId: 'working' }), stages)).toBeNull();
  });

  it('a task in Abortada reads the day it got there too', () => {
    const aborted = task(2, { stageId: 'aborted', enteredStageAt: deliveredOn });
    expect(deliveredDayOf(aborted, stages)).toBe('03/12/26');
  });

  it('"Data de entrega" sorts Entregues by when they were delivered', () => {
    expect(listOrderOf('due', 'delivered')).toBe('newestInStage');
    expect(listOrderOf('due', 'open')).toBe('due');
    expect(listOrderOf('due', 'all')).toBe('due');
    expect(listOrderOf('recent', 'delivered')).toBe('newestCreated');
  });
});
