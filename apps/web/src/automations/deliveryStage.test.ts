import type { StageResponse, StageTimeBehaviour } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { lacksDeliveryStage } from './deliveryStage.js';

function stage(timeBehaviour: StageTimeBehaviour, isAborted = false): StageResponse {
  return { id: timeBehaviour, timeBehaviour, isAborted, isFixed: false } as StageResponse;
}

const rule = { triggerTypeId: 't-web', followups: [] };

describe('the warning that chain rules need a delivery stage', () => {
  it('shows when the board has rules and no done stage to deliver to', () => {
    // Regression (2026-11-29): columns made with Nova coluna were all "not counting", so the
    // board's Entregue never delivered and its rules never offered anything.
    expect(lacksDeliveryStage([stage('not_counting'), stage('counting')], [rule])).toBe(true);
  });

  it('shows when the only done stage is aborted, which never offers the next task', () => {
    expect(lacksDeliveryStage([stage('counting'), stage('done', true)], [rule])).toBe(true);
  });

  it('does not show with a delivery stage, nor on a board without rules', () => {
    expect(lacksDeliveryStage([stage('counting'), stage('done')], [rule])).toBe(false);
    expect(lacksDeliveryStage([stage('counting')], [])).toBe(false);
  });
});
