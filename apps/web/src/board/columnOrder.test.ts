import type { BoardStageResponse, StageTimeBehaviour } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  columnDeletion,
  columnGroup,
  dropPlacement,
  sideMovePlacement,
  withColumnMoved,
} from './columnOrder.js';

function stage(
  id: string,
  timeBehaviour: StageTimeBehaviour = 'counting',
  extra: Partial<BoardStageResponse> = {},
): BoardStageResponse {
  return { id, timeBehaviour, isFixed: false, hasTasks: false, ...extra } as BoardStageResponse;
}

/** Backlog, three open columns, then two done columns. */
function board(): BoardStageResponse[] {
  return [
    stage('backlog', 'not_counting', { isFixed: true }),
    stage('a'),
    stage('b', 'paused'),
    stage('c'),
    stage('delivered', 'done'),
    stage('aborted', 'done', { isAborted: true }),
  ];
}

const idsOf = (stages: readonly BoardStageResponse[]) => stages.map((s) => s.id);

describe('columnGroup', () => {
  it('sorts the Backlog, the open columns and the done columns apart', () => {
    expect(board().map(columnGroup)).toEqual(['fixed', 'open', 'open', 'open', 'done', 'done']);
  });
});

describe('sideMovePlacement', () => {
  it('moves a column left by placing it before the one on its left', () => {
    expect(sideMovePlacement(board(), 'b', 'left')).toEqual({ before: 'a' });
  });

  it('moves a column right by placing it after the one on its right', () => {
    expect(sideMovePlacement(board(), 'b', 'right')).toEqual({ after: 'c' });
  });

  it('stops an open column at the Backlog and at the done columns', () => {
    expect(sideMovePlacement(board(), 'a', 'left')).toBeNull();
    expect(sideMovePlacement(board(), 'c', 'right')).toBeNull();
  });

  it('moves a done column only among the done columns', () => {
    expect(sideMovePlacement(board(), 'aborted', 'left')).toEqual({ before: 'delivered' });
    expect(sideMovePlacement(board(), 'delivered', 'right')).toEqual({ after: 'aborted' });
    expect(sideMovePlacement(board(), 'delivered', 'left')).toBeNull();
    expect(sideMovePlacement(board(), 'aborted', 'right')).toBeNull();
  });

  it('never moves the Backlog, nor a column that is not on the board', () => {
    expect(sideMovePlacement(board(), 'backlog', 'right')).toBeNull();
    expect(sideMovePlacement(board(), 'gone', 'left')).toBeNull();
  });
});

describe('dropPlacement', () => {
  it('dropped on a column to its right, goes after that column', () => {
    expect(dropPlacement(board(), 'a', 'c')).toEqual({ after: 'c' });
    expect(dropPlacement(board(), 'delivered', 'aborted')).toEqual({ after: 'aborted' });
  });

  it('dropped on a column to its left, goes before that column', () => {
    expect(dropPlacement(board(), 'c', 'a')).toEqual({ before: 'a' });
  });

  it('dropped on itself, on the Backlog or on the other group, stays put', () => {
    expect(dropPlacement(board(), 'b', 'b')).toBeNull();
    expect(dropPlacement(board(), 'b', 'backlog')).toBeNull();
    expect(dropPlacement(board(), 'b', 'delivered')).toBeNull();
    expect(dropPlacement(board(), 'delivered', 'c')).toBeNull();
  });
});

describe('withColumnMoved', () => {
  it('shows the board in the new order before the server answers', () => {
    expect(idsOf(withColumnMoved(board(), 'a', { after: 'c' }))).toEqual([
      'backlog',
      'b',
      'c',
      'a',
      'delivered',
      'aborted',
    ]);
    expect(idsOf(withColumnMoved(board(), 'c', { before: 'a' }))).toEqual([
      'backlog',
      'c',
      'a',
      'b',
      'delivered',
      'aborted',
    ]);
  });

  it('leaves the board as it is for a neighbour it does not know', () => {
    expect(idsOf(withColumnMoved(board(), 'a', { after: 'gone' }))).toEqual(idsOf(board()));
  });
});

describe('columnDeletion', () => {
  it('offers Apagar coluna for an empty column, open or done', () => {
    expect(columnDeletion(board(), stage('a'))).toBe('allowed');
    expect(columnDeletion(board(), stage('aborted', 'done'))).toBe('allowed');
  });

  it('shows it disabled while the column still holds tasks, delivered ones included', () => {
    expect(columnDeletion(board(), stage('a', 'counting', { hasTasks: true }))).toBe('has_tasks');
  });

  it('treats a column it was told nothing about as holding tasks', () => {
    const { hasTasks: _unknown, ...withoutHint } = stage('a');
    expect(columnDeletion(board(), withoutHint)).toBe('has_tasks');
  });

  it('keeps the board its last done column', () => {
    const oneDone = board().filter((other) => other.id !== 'aborted');
    expect(columnDeletion(oneDone, stage('delivered', 'done'))).toBe('last_done');
  });

  it('offers it for the Backlog too, once it is empty', () => {
    // Regression (2026-12-03): the owner asked for the Backlog to be deletable, like any column.
    const backlog = stage('backlog', 'not_counting', { isFixed: true });
    expect(columnDeletion(board(), backlog)).toBe('allowed');
    expect(columnDeletion(board(), { ...backlog, hasTasks: true })).toBe('has_tasks');
  });

  it('keeps the board its last open column, where new tasks land', () => {
    const oneOpen = [stage('a'), stage('delivered', 'done')];
    expect(columnDeletion(oneOpen, stage('a'))).toBe('last_open');
    const backlogAlone = [stage('backlog', 'not_counting', { isFixed: true })];
    expect(columnDeletion(backlogAlone, backlogAlone[0]!)).toBe('last_open');
  });
});
