// Where each commit of Registro's tree goes: its row and its lane, like a git graph. The main task
// is the trunk (lane 0); each follow-up is a branch in a lane of its own that leaves its parent's
// lane at the delivery that offered it (spec §22); a follow-up still to be created is a stub just
// after its parent's last delivery.
//
// Newest at the top, as in the list view and in `git log --graph`: switching between Lista and
// Árvore keeps the latest change where the eye already is.
//
// Lanes are not reused once a branch ends: a chain has at most six tasks, so a lane per task stays
// narrow, and a task keeps the same lane (and colour) whatever the filter.
import type { TreeCommitKind } from './treeCommits.js';

export type LayoutTask = { number: number; parentNumber: number | null };
export type LayoutCommit = { key: string; taskNumber: number; kind: TreeCommitKind };
export type LayoutPending = { id: string; parentNumber: number };

/** A row of the tree: a commit of a task, or the stub of a follow-up still to be created. */
export type TreeRow<C, P> =
  { kind: 'commit'; commit: C; lane: number } | { kind: 'stub'; pending: P; lane: number };

/**
 * One lane's line, from its newest row (`topRow`) to its oldest (`bottomRow`). `fork`: the
 * parent's commit it leaves from, null for the trunk and for a task whose parent is not drawn.
 */
export type TreeLane = {
  lane: number;
  taskNumber: number | null;
  pendingId: string | null;
  topRow: number;
  bottomRow: number;
  fork: { lane: number; row: number } | null;
};

export type TreeLayout<C, P> = { rows: TreeRow<C, P>[]; lanes: TreeLane[]; laneCount: number };

type Slot<C, P> = { kind: 'commit'; commit: C } | { kind: 'stub'; pending: P };

/** The last index in `slots`, before `before`, of a commit of `taskNumber` that matches. */
function lastCommitIndex<C extends LayoutCommit, P>(
  slots: Slot<C, P>[],
  taskNumber: number,
  before: number,
  onlyDeliveries: boolean,
): number | null {
  for (let index = before - 1; index >= 0; index--) {
    const slot = slots[index]!;
    if (slot.kind !== 'commit' || slot.commit.taskNumber !== taskNumber) continue;
    if (onlyDeliveries && slot.commit.kind !== 'delivered') continue;
    return index;
  }
  return null;
}

/** Oldest first: the commits, each stub right after its parent's last delivery. */
function slotsOf<C extends LayoutCommit, P extends LayoutPending>(
  commits: C[],
  pending: P[],
): Slot<C, P>[] {
  const slots: Slot<C, P>[] = [];
  const asSlots = commits.map((commit): Slot<C, P> => ({ kind: 'commit', commit }));
  asSlots.forEach((slot, index) => {
    slots.push(slot);
    for (const item of pending) {
      const delivery = lastCommitIndex(asSlots, item.parentNumber, asSlots.length, true);
      if (delivery === index) slots.push({ kind: 'stub', pending: item });
    }
  });
  return slots;
}

/** Where a lane whose first slot is `first` leaves its parent's lane: the delivery, else the last commit before. */
function forkSlot<C extends LayoutCommit, P>(
  slots: Slot<C, P>[],
  parentNumber: number,
  first: number,
): number | null {
  return (
    lastCommitIndex(slots, parentNumber, first, true) ??
    lastCommitIndex(slots, parentNumber, first, false)
  );
}

export function layoutTree<C extends LayoutCommit, P extends LayoutPending>(input: {
  mainNumber: number | null;
  /** The main task first, then the follow-ups in chain order. */
  tasks: LayoutTask[];
  /** Oldest first. */
  commits: C[];
  pending: P[];
}): TreeLayout<C, P> {
  const slots = slotsOf(input.commits, input.pending);
  const rowOf = (index: number) => slots.length - 1 - index;
  const laneOfTask = new Map<number, number>();
  const laneOfPending = new Map<string, number>();
  const lanes: TreeLane[] = [];

  const ordered = [
    ...input.tasks.filter((task) => task.number === input.mainNumber),
    ...input.tasks.filter((task) => task.number !== input.mainNumber),
  ];
  for (const task of ordered) {
    const indices = slots.flatMap((slot, index) =>
      slot.kind === 'commit' && slot.commit.taskNumber === task.number ? [index] : [],
    );
    if (indices.length === 0) continue;
    const first = indices[0]!;
    const parentLane = task.parentNumber === null ? undefined : laneOfTask.get(task.parentNumber);
    const fork = parentLane === undefined ? null : forkSlot(slots, task.parentNumber!, first);
    const lane = lanes.length;
    laneOfTask.set(task.number, lane);
    lanes.push({
      lane,
      taskNumber: task.number,
      pendingId: null,
      topRow: rowOf(indices[indices.length - 1]!),
      bottomRow: rowOf(first),
      fork: fork === null ? null : { lane: parentLane!, row: rowOf(fork) },
    });
  }

  slots.forEach((slot, index) => {
    if (slot.kind !== 'stub') return;
    const parentLane = laneOfTask.get(slot.pending.parentNumber)!;
    const lane = lanes.length;
    laneOfPending.set(slot.pending.id, lane);
    lanes.push({
      lane,
      taskNumber: null,
      pendingId: slot.pending.id,
      topRow: rowOf(index),
      bottomRow: rowOf(index),
      fork: { lane: parentLane, row: rowOf(index - 1) },
    });
  });

  const rows = slots
    .map((slot): TreeRow<C, P> => {
      if (slot.kind === 'stub') {
        return { ...slot, lane: laneOfPending.get(slot.pending.id)! };
      }
      return { ...slot, lane: laneOfTask.get(slot.commit.taskNumber) ?? 0 };
    })
    .reverse();
  return { rows, lanes, laneCount: lanes.length };
}
