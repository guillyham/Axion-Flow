import type { ChainFollowupResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { offeredFollowupId } from './chainNext.js';

const item = (id: string, round: number, position: number, taskNumber: number | null) =>
  ({
    id,
    round,
    position,
    typeId: 't',
    typeName: 'Revisão',
    maxDurationMinutes: null,
    task:
      taskNumber === null ? null : { number: taskNumber, title: '', stageName: '', isDone: false },
  }) as ChainFollowupResponse;

describe('offeredFollowupId', () => {
  it('offers the chain’s first follow-up for the main task', () => {
    expect(offeredFollowupId(100, [item('a', 1, 0, null), item('b', 1, 1, null)])).toBe('a');
  });

  it('offers the first follow-up of the latest round for the main task', () => {
    const chain = [item('a', 1, 0, 101), item('b', 1, 1, null), item('c', 2, 0, null)];
    expect(offeredFollowupId(100, chain)).toBe('c');
  });

  it('offers the next follow-up of its own round for a follow-up', () => {
    const chain = [item('a', 1, 0, 101), item('b', 1, 1, null), item('c', 2, 0, 102)];
    expect(offeredFollowupId(101, chain)).toBe('b');
    expect(offeredFollowupId(102, chain)).toBeNull();
  });
});
