import { describe, expect, it } from 'vitest';
import type { TreeCommitKind } from './treeCommits.js';
import { layoutTree, type LayoutCommit } from './treeLayout.js';

let nextKey = 0;
const commit = (taskNumber: number, kind: TreeCommitKind): LayoutCommit => ({
  key: `c${nextKey++}`,
  taskNumber,
  kind,
});

/** Each row as `lane:task:kind` (or `lane:stub`), newest first, as the tree shows them. */
function rowsOf(layout: ReturnType<typeof layoutTree>): string[] {
  return layout.rows.map((row) =>
    row.kind === 'stub'
      ? `${row.lane}:stub`
      : `${row.lane}:${row.commit.taskNumber}:${row.commit.kind}`,
  );
}

describe('layoutTree', () => {
  it('draws a task outside a chain as one lane, newest at the top', () => {
    const layout = layoutTree({
      mainNumber: 100,
      tasks: [{ number: 100, parentNumber: null }],
      commits: [commit(100, 'created'), commit(100, 'moved'), commit(100, 'delivered')],
      pending: [],
    });

    expect(rowsOf(layout)).toEqual(['0:100:delivered', '0:100:moved', '0:100:created']);
    expect(layout.laneCount).toBe(1);
    expect(layout.lanes).toEqual([
      { lane: 0, taskNumber: 100, pendingId: null, topRow: 0, bottomRow: 2, fork: null },
    ]);
  });

  it('branches a follow-up off the delivery that offered it, in a lane of its own', () => {
    const layout = layoutTree({
      mainNumber: 100,
      tasks: [
        { number: 100, parentNumber: null },
        { number: 101, parentNumber: 100 },
      ],
      commits: [
        commit(100, 'created'),
        commit(100, 'delivered'),
        commit(101, 'created'),
        commit(101, 'moved'),
      ],
      pending: [],
    });

    expect(rowsOf(layout)).toEqual([
      '1:101:moved',
      '1:101:created',
      '0:100:delivered',
      '0:100:created',
    ]);
    expect(layout.lanes[1]).toEqual({
      lane: 1,
      taskNumber: 101,
      pendingId: null,
      topRow: 0,
      bottomRow: 1,
      fork: { lane: 0, row: 2 },
    });
  });

  it('keeps the trunk going after the branch on a redelivery, with a second delivery commit', () => {
    const layout = layoutTree({
      mainNumber: 100,
      tasks: [
        { number: 100, parentNumber: null },
        { number: 101, parentNumber: 100 },
      ],
      commits: [
        commit(100, 'created'),
        commit(100, 'delivered'),
        commit(101, 'created'),
        commit(100, 'reopened'),
        commit(100, 'boardMoved'),
        commit(100, 'delivered'),
      ],
      pending: [],
    });

    expect(rowsOf(layout)).toEqual([
      '0:100:delivered',
      '0:100:boardMoved',
      '0:100:reopened',
      '1:101:created',
      '0:100:delivered',
      '0:100:created',
    ]);
    // The branch leaves from the first delivery, the one before the follow-up was created.
    expect(layout.lanes[1]!.fork).toEqual({ lane: 0, row: 4 });
    expect(layout.lanes[0]).toMatchObject({ topRow: 0, bottomRow: 5 });
  });

  it('branches each round of the chain off the delivery that offered it', () => {
    const layout = layoutTree({
      mainNumber: 100,
      tasks: [
        { number: 100, parentNumber: null },
        { number: 101, parentNumber: 100 },
      ],
      commits: [
        commit(100, 'created'),
        commit(100, 'delivered'),
        commit(101, 'created'),
        commit(100, 'reopened'),
        commit(100, 'delivered'),
      ],
      // Round 2's first step, offered by the second delivery.
      pending: [{ id: 'round-2', parentNumber: 100 }],
    });

    expect(rowsOf(layout)).toEqual([
      '2:stub',
      '0:100:delivered',
      '0:100:reopened',
      '1:101:created',
      '0:100:delivered',
      '0:100:created',
    ]);
    expect(layout.lanes[1]!.fork).toEqual({ lane: 0, row: 4 });
    expect(layout.lanes[2]!.fork).toEqual({ lane: 0, row: 1 });
  });

  it('draws a follow-up still to be created as a stub right after its parent’s delivery', () => {
    const layout = layoutTree({
      mainNumber: 100,
      tasks: [{ number: 100, parentNumber: null }],
      commits: [commit(100, 'created'), commit(100, 'delivered'), commit(100, 'detail')],
      pending: [{ id: 'f1', parentNumber: 100 }],
    });

    expect(rowsOf(layout)).toEqual(['0:100:detail', '1:stub', '0:100:delivered', '0:100:created']);
    expect(layout.lanes[1]).toEqual({
      lane: 1,
      taskNumber: null,
      pendingId: 'f1',
      topRow: 1,
      bottomRow: 1,
      fork: { lane: 0, row: 2 },
    });
  });

  it('draws no stub while its parent has not been delivered', () => {
    const layout = layoutTree({
      mainNumber: 100,
      tasks: [{ number: 100, parentNumber: null }],
      commits: [commit(100, 'created'), commit(100, 'moved')],
      pending: [{ id: 'f1', parentNumber: 100 }],
    });

    expect(rowsOf(layout)).toEqual(['0:100:moved', '0:100:created']);
    expect(layout.laneCount).toBe(1);
  });

  it('branches a later follow-up off the follow-up before it', () => {
    const layout = layoutTree({
      mainNumber: 100,
      tasks: [
        { number: 100, parentNumber: null },
        { number: 101, parentNumber: 100 },
        { number: 102, parentNumber: 101 },
      ],
      commits: [
        commit(100, 'created'),
        commit(100, 'delivered'),
        commit(101, 'created'),
        commit(101, 'delivered'),
        commit(102, 'created'),
      ],
      pending: [],
    });

    expect(rowsOf(layout)).toEqual([
      '2:102:created',
      '1:101:delivered',
      '1:101:created',
      '0:100:delivered',
      '0:100:created',
    ]);
    expect(layout.lanes[2]!.fork).toEqual({ lane: 1, row: 1 });
  });

  it('starts a follow-up from nothing when its parent is not drawn', () => {
    const layout = layoutTree({
      mainNumber: null,
      tasks: [{ number: 101, parentNumber: null }],
      commits: [commit(101, 'created'), commit(101, 'moved')],
      pending: [],
    });

    expect(rowsOf(layout)).toEqual(['0:101:moved', '0:101:created']);
    expect(layout.lanes[0]!.fork).toBeNull();
  });

  it('branches from the parent’s last commit when the follow-up came before any delivery', () => {
    const layout = layoutTree({
      mainNumber: 100,
      tasks: [
        { number: 100, parentNumber: null },
        { number: 101, parentNumber: 100 },
      ],
      commits: [commit(100, 'created'), commit(100, 'moved'), commit(101, 'created')],
      pending: [],
    });

    expect(layout.lanes[1]!.fork).toEqual({ lane: 0, row: 1 });
  });
});
