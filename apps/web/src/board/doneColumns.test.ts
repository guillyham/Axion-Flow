import type { StageResponse, TaskResponse } from '@rr/shared';
import { expect, test } from 'vitest';
import { deliveredAt, isCollapsed, withDoneStageOpen } from './doneColumns.js';

const stage = (id: string, timeBehaviour: StageResponse['timeBehaviour'], isAborted = false) =>
  ({ id, timeBehaviour, isAborted }) as StageResponse;

test('a done column starts collapsed until the person opens it', () => {
  const entregue = stage('done-1', 'done');
  expect(isCollapsed(entregue, [])).toBe(true);
  expect(isCollapsed(entregue, ['done-1'])).toBe(false);
});

test('only done stages collapse', () => {
  expect(isCollapsed(stage('work', 'counting'), [])).toBe(false);
  expect(isCollapsed(stage('paused', 'paused'), [])).toBe(false);
});

test('opening adds the stage once and closing removes it, keeping the others', () => {
  expect(withDoneStageOpen(['a'], 'b', true)).toEqual(['a', 'b']);
  expect(withDoneStageOpen(['a', 'b'], 'b', true)).toEqual(['a', 'b']);
  expect(withDoneStageOpen(['a', 'b'], 'a', false)).toEqual(['b']);
});

// Regression: the done column's "entregue 25/11" never showed (the date came from a stub).
test('a task in a done stage was delivered when it entered that stage', () => {
  const stages = [stage('work', 'counting'), stage('done-1', 'done')];
  const task = { stageId: 'done-1', enteredStageAt: '2026-11-25T14:00:00.000Z' } as TaskResponse;
  expect(deliveredAt(task, stages)).toBe('2026-11-25T14:00:00.000Z');
});

// Owner, 2026-12-09: a task in Abortada keeps the day it got there too (task 16979).
test('a task in Abortada has the moment it got there; one in an open stage has none', () => {
  const stages = [stage('work', 'counting'), stage('aborted', 'done', true)];
  const entered = '2026-11-25T14:00:00.000Z';
  const working = { stageId: 'work', enteredStageAt: entered } as TaskResponse;
  const dropped = { stageId: 'aborted', enteredStageAt: entered } as TaskResponse;
  expect(deliveredAt(working, stages)).toBeNull();
  expect(deliveredAt(dropped, stages)).toBe(entered);
});
