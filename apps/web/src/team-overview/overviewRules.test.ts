// The small rules of the Equipes overview: what counts as late, which board "+ Tarefa" opens on,
// how "na etapa desde" reads, and the summary beside a team's name.
import type {
  BoardListItemResponse,
  OverviewPersonResponse,
  OverviewTaskResponse,
} from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { boardForNewTask, isLate, stageSinceDay, teamSummary } from './overviewRules.js';

const now = new Date('2026-11-28T15:00:00.000Z');

function task(changes: Partial<OverviewTaskResponse> = {}): OverviewTaskResponse {
  return { number: 1, title: 'Tarefa', isUrgent: false, desiredDueAt: null, ...changes };
}

function board(changes: Partial<BoardListItemResponse> = {}): BoardListItemResponse {
  return {
    id: 'board-1',
    name: 'Quadro',
    teamIds: [],
    isLocked: false,
    allowedBoardActions: [],
    stages: [],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    ...changes,
  } as BoardListItemResponse;
}

describe('isLate', () => {
  it('is late once the desired due time has passed, never without one', () => {
    const late = task({ number: 1, desiredDueAt: '2026-11-27T12:00:00.000Z' });
    const later = task({ number: 2, desiredDueAt: '2026-11-30T12:00:00.000Z' });
    const undated = task({ number: 3 });

    expect([late, later, undated].map((each) => isLate(each, now))).toEqual([true, false, false]);
  });
});

describe('boardForNewTask', () => {
  it('prefers the board the person last opened', () => {
    const boards = [board({ id: 'a' }), board({ id: 'b' })];

    expect(boardForNewTask('b', boards)).toBe('b');
  });

  it('falls back to the first open board when there is none, or it is locked', () => {
    const boards = [board({ id: 'a', isLocked: true }), board({ id: 'b' })];

    expect(boardForNewTask(null, boards)).toBe('b');
    expect(boardForNewTask('a', boards)).toBe('b');
  });

  it('has none when every board is locked', () => {
    expect(boardForNewTask(null, [board({ isLocked: true })])).toBeNull();
  });
});

describe('stageSinceDay', () => {
  const noon = new Date(2026, 11, 4, 12, 0);

  it('is today for a time earlier the same day', () => {
    expect(stageSinceDay(new Date(2026, 11, 4, 0, 5), noon)).toBe('today');
  });

  it('is yesterday for any time the day before', () => {
    expect(stageSinceDay(new Date(2026, 11, 3, 23, 59), noon)).toBe('yesterday');
    expect(stageSinceDay(new Date(2026, 11, 3, 0, 0), noon)).toBe('yesterday');
  });

  it('is earlier from two days before', () => {
    expect(stageSinceDay(new Date(2026, 11, 2, 23, 59), noon)).toBe('earlier');
  });
});

describe('teamSummary', () => {
  function person(changes: Partial<OverviewPersonResponse>): OverviewPersonResponse {
    return {
      userId: 'user',
      name: 'Pessoa',
      isManager: false,
      workingOn: null,
      assigned: [],
      assignedCount: 0,
      lateCount: 0,
      urgentCount: 0,
      delivered: [],
      deliveredCount: 0,
      ...changes,
    };
  }
  const working = {
    number: 1,
    title: 'Tarefa',
    clientName: null,
    projectName: null,
    since: now.toISOString(),
  };

  it('counts who has a task in progress and adds up the open and delivered counts', () => {
    const people = [
      person({ workingOn: working, assignedCount: 8, deliveredCount: 4 }),
      person({ assignedCount: 3, deliveredCount: 1 }),
      person({ workingOn: working, assignedCount: 14, deliveredCount: 0 }),
    ];

    expect(teamSummary(people)).toEqual({ workingCount: 2, openCount: 25, deliveredCount: 5 });
  });

  it('is all zeros for a team with nobody in it', () => {
    expect(teamSummary([])).toEqual({ workingCount: 0, openCount: 0, deliveredCount: 0 });
  });
});
