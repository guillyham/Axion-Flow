import type { StageResponse, StageTimeBehaviour } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import {
  columnKindOf,
  editedStageChanges,
  isLastDoneStage,
  NEW_COLUMN_KIND,
  newStageBody,
  stageSettingsOf,
} from './columnKinds.js';

function stage(
  id: string,
  timeBehaviour: StageTimeBehaviour = 'counting',
  extra: Partial<StageResponse> = {},
): StageResponse {
  return {
    id,
    name: id,
    timeBehaviour,
    isFixed: false,
    isAborted: false,
    ...extra,
  } as StageResponse;
}

const backlog = stage('backlog', 'not_counting', { isFixed: true });

describe('column kinds', () => {
  it('reads a done stage that is aborted as Abortada, and the others by their time behaviour', () => {
    expect(columnKindOf(stage('a', 'counting'))).toBe('counting');
    expect(columnKindOf(stage('b', 'not_counting'))).toBe('not_counting');
    expect(columnKindOf(stage('c', 'done'))).toBe('done');
    expect(columnKindOf(stage('d', 'done', { isAborted: true }))).toBe('aborted');
  });

  it('turns a kind back into the stage settings the API takes', () => {
    expect(stageSettingsOf('paused')).toEqual({ timeBehaviour: 'paused', isAborted: false });
    expect(stageSettingsOf('done')).toEqual({ timeBehaviour: 'done', isAborted: false });
    expect(stageSettingsOf('aborted')).toEqual({ timeBehaviour: 'done', isAborted: true });
  });

  it('starts a new column as counting', () => {
    expect(NEW_COLUMN_KIND).toBe('counting');
  });
});

describe('a new column', () => {
  const stages = [backlog, stage('a'), stage('delivered', 'done')];

  it('goes before the first done column when it is open', () => {
    expect(newStageBody(stages, '  Revisão ', 'counting')).toEqual({
      name: 'Revisão',
      timeBehaviour: 'counting',
      isAborted: false,
      before: 'delivered',
    });
  });

  it('goes to the end when it is done or aborted, or the board has no done column', () => {
    expect(newStageBody(stages, 'Entregue', 'done')).toEqual({
      name: 'Entregue',
      timeBehaviour: 'done',
      isAborted: false,
    });
    expect(newStageBody(stages, 'Abortada', 'aborted')).toEqual({
      name: 'Abortada',
      timeBehaviour: 'done',
      isAborted: true,
    });
    expect(newStageBody([backlog], 'Fazer', 'paused')).toEqual({
      name: 'Fazer',
      timeBehaviour: 'paused',
      isAborted: false,
    });
  });
});

describe('Editar coluna', () => {
  it('sends only what changed, and nothing when nothing did', () => {
    const doing = stage('doing', 'not_counting', { name: 'Entregue' });
    expect(editedStageChanges(doing, { name: 'Entregue', kind: 'not_counting' })).toBeNull();
    expect(editedStageChanges(doing, { name: ' Feita ', kind: 'not_counting' })).toEqual({
      name: 'Feita',
    });
    expect(editedStageChanges(doing, { name: 'Entregue', kind: 'done' })).toEqual({
      timeBehaviour: 'done',
    });
  });

  it('sends the aborted flag with the time behaviour when either changes', () => {
    const aborted = stage('aborted', 'done', { isAborted: true });
    expect(editedStageChanges(aborted, { name: 'aborted', kind: 'paused' })).toEqual({
      timeBehaviour: 'paused',
      isAborted: false,
    });
    const delivered = stage('delivered', 'done');
    expect(editedStageChanges(delivered, { name: 'delivered', kind: 'aborted' })).toEqual({
      isAborted: true,
    });
  });

  it('knows the board’s last done column, which has to stay done', () => {
    const delivered = stage('delivered', 'done');
    const aborted = stage('aborted', 'done', { isAborted: true });
    expect(isLastDoneStage([backlog, stage('a'), delivered], delivered)).toBe(true);
    expect(isLastDoneStage([backlog, delivered, aborted], delivered)).toBe(false);
    expect(isLastDoneStage([backlog, stage('a'), delivered], stage('a'))).toBe(false);
  });
});
