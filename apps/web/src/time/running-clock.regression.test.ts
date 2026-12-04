// Regression: after a pause, play showed "0:00:00" on the card although the task already had
// "0h03 de 12h": the card's clock counted only the new stretch. A running clock shows the task's
// total (everyone's time, running timers included), the same figure as "0h03 de 12h" beside it,
// so it carries on from the earlier total instead of starting again.
import type { BoardTimeResponse } from '@rr/shared';
import { describe, expect, test } from 'vitest';
import { cardTime } from './timeTotals.js';

const NOW = Date.parse('2026-11-29T12:00:00.000Z');

describe('a card’s running clock', () => {
  test('carries on from the task’s earlier total after play', () => {
    const pausedThenPlayed: BoardTimeResponse['items'][number] = {
      taskNumber: 64187,
      workedSeconds: 180,
      running: [{ userId: 'ANA', userName: 'Ana', startedAt: '2026-11-29T11:59:56.000Z' }],
    };

    const { runner } = cardTime(pausedThenPlayed, 'ANA', NOW);

    expect(runner?.clockSeconds).toBe(184);
  });

  test('is the same figure as the worked time the card shows when paused', () => {
    const item: BoardTimeResponse['items'][number] = {
      taskNumber: 64187,
      workedSeconds: 180,
      running: [{ userId: 'BIA', userName: 'Bia', startedAt: '2026-11-29T11:59:00.000Z' }],
    };

    const time = cardTime(item, 'ANA', NOW);

    expect(time.runner?.clockSeconds).toBe(time.workedSeconds);
  });
});
