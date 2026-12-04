// Regression: Tempo trabalhado read "8h30 de 5h estimadas … Restam 0h00" under a full green bar.
// Past the estimate the task is over it: the bar turns red and the line says by how much.
import { describe, expect, test } from 'vitest';
import { estimateStanding } from './timeText.js';

describe('estimateStanding', () => {
  test('past the estimate, the task is over it by the difference', () => {
    expect(estimateStanding(510, 300)).toEqual({ kind: 'over', minutes: 210 });
  });

  test('under the estimate, the rest is what is left', () => {
    expect(estimateStanding(250, 480)).toEqual({ kind: 'left', minutes: 230 });
  });

  test('exactly on the estimate, nothing is left and nothing is over', () => {
    expect(estimateStanding(300, 300)).toEqual({ kind: 'left', minutes: 0 });
  });

  test('without an estimate there is nothing to stand against', () => {
    expect(estimateStanding(250, null)).toBeNull();
  });
});
