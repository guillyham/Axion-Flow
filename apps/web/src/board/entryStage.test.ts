import type { StageResponse, StageTimeBehaviour } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { entryStageId } from './entryStage.js';

function stage(id: string, timeBehaviour: StageTimeBehaviour, isFixed = false): StageResponse {
  return { id, timeBehaviour, isFixed, isAborted: false } as StageResponse;
}

describe('the column a task goes to when nobody picks one', () => {
  it('is the Backlog, whatever it is called', () => {
    const stages = [stage('entrada', 'not_counting', true), stage('doing', 'counting')];
    expect(entryStageId(stages)).toBe('entrada');
  });

  it('is the first open column on a board whose Backlog was removed', () => {
    // Regression (2026-12-03): the Backlog can be deleted; the server then puts new tasks in the
    // board's first column, which is open.
    const stages = [stage('doing', 'counting'), stage('review', 'paused'), stage('done', 'done')];
    expect(entryStageId(stages)).toBe('doing');
  });

  it('is nothing for a board without an open column', () => {
    expect(entryStageId([stage('done', 'done')])).toBeNull();
    expect(entryStageId([])).toBeNull();
  });
});
