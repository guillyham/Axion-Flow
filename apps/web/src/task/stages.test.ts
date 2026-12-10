import type { StageResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { deliveryStage, isReopening, openStages, stageNeighbours } from './stages.js';

function stage(
  id: string,
  timeBehaviour: StageResponse['timeBehaviour'] = 'not_counting',
  isAborted = false,
): StageResponse {
  return {
    id,
    boardId: 'board',
    name: id,
    position: id,
    timeBehaviour,
    isFixed: false,
    isAborted,
    isOrganizedAutomatically: false,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };
}

describe('stageNeighbours', () => {
  const stages = [stage('Backlog'), stage('Trabalhando'), stage('Entregue')];

  it('gives the stages right before and right after the current one', () => {
    const { previous, next } = stageNeighbours(stages, 'Trabalhando');
    expect(previous?.id).toBe('Backlog');
    expect(next?.id).toBe('Entregue');
  });

  it('has no previous stage on the first one and no next on the last', () => {
    expect(stageNeighbours(stages, 'Backlog').previous).toBeNull();
    expect(stageNeighbours(stages, 'Entregue').next).toBeNull();
  });

  it('has neither for a stage that is not on the board', () => {
    expect(stageNeighbours(stages, 'Outra')).toEqual({ previous: null, next: null });
  });
});

describe('deliveryStage', () => {
  it('is the first done stage of the board', () => {
    const stages = [
      stage('Backlog'),
      stage('Trabalhando', 'counting'),
      stage('Entregue', 'done'),
      stage('Arquivada', 'done'),
    ];
    expect(deliveryStage(stages)?.id).toBe('Entregue');
  });

  it('skips an aborted done stage, which is for dropped work', () => {
    const stages = [stage('Backlog'), stage('Abortada', 'done', true), stage('Entregue', 'done')];
    expect(deliveryStage(stages)?.id).toBe('Entregue');
  });

  it('is null on a board without a done stage', () => {
    expect(deliveryStage([stage('Backlog'), stage('Trabalhando', 'counting')])).toBeNull();
  });
});

describe('reopening', () => {
  const stages = [
    stage('Backlog'),
    stage('Trabalhando', 'counting'),
    stage('Revisão', 'paused'),
    stage('Entregue', 'done'),
    stage('Abortada', 'done', true),
  ];

  it('lists the open stages, the one right before the done stages last', () => {
    expect(openStages(stages).map((open) => open.id)).toEqual([
      'Backlog',
      'Trabalhando',
      'Revisão',
    ]);
  });

  it('is a move from a done stage to an open one, aborted counting as done', () => {
    expect(isReopening(stages, 'Entregue', 'Revisão')).toBe(true);
    expect(isReopening(stages, 'Abortada', 'Backlog')).toBe(true);
    expect(isReopening(stages, 'Entregue', 'Abortada')).toBe(false);
    expect(isReopening(stages, 'Trabalhando', 'Revisão')).toBe(false);
  });
});
