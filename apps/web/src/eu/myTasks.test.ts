import type { TaskResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { dueOf, isDelivered, isLate, sortTasks, usualSortDirection } from './myTasks.js';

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
    chain: { main: null, followups: [] },
    commentCount: 0,
    estimateMinutes: null,
    isOngoing: false,
    boardName: 'Sprint 150',
    canOpenBoard: true,
    stageName: 'Backlog',
    canEdit: true,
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

  it('most recent: newest created first', () => {
    expect(sortTasks(tasks, 'recent', []).map((t) => t.number)).toEqual([3, 1, 2]);
  });

  it('latest news: last changed first', () => {
    expect(sortTasks(tasks, 'news', []).map((t) => t.number)[0]).toBe(2);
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
