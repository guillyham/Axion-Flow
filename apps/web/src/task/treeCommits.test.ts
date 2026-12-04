import type { HistoryEntryResponse, HistoryStageResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { treeCommitKind, treeCommits } from './treeCommits.js';

const stages: HistoryStageResponse[] = [
  { id: 'backlog', name: 'Backlog', timeBehaviour: 'not_counting', isAborted: false },
  { id: 'doing', name: 'Fazendo', timeBehaviour: 'counting', isAborted: false },
  { id: 'done', name: 'Entregue', timeBehaviour: 'done', isAborted: false },
  { id: 'dropped', name: 'Cancelada', timeBehaviour: 'done', isAborted: true },
  { id: 'other-backlog', name: 'Backlog', timeBehaviour: 'not_counting', isAborted: false },
];
const stageOf = (id: string) => stages.find((stage) => stage.id === id);

const entry = (
  type: string,
  data: Record<string, unknown> = {},
  taskNumber = 100,
): HistoryEntryResponse => ({
  id: `${type}-${JSON.stringify(data)}`,
  at: '2026-11-28T10:00:00.000Z',
  actor: null,
  type,
  data,
  taskNumber,
});

const move = (fromStageId: string, toStageId: string, boards?: [string, string]) =>
  entry('task.moved', {
    fromStageId,
    toStageId,
    ...(boards ? { fromBoardId: boards[0], toBoardId: boards[1] } : {}),
  });

describe('treeCommitKind', () => {
  it('calls a move into a done stage from one that is not a delivery', () => {
    expect(treeCommitKind(move('doing', 'done'), stageOf)).toBe('delivered');
  });

  it('does not call a move into an aborted stage a delivery', () => {
    expect(treeCommitKind(move('doing', 'dropped'), stageOf)).toBe('moved');
  });

  it('calls a move out of a done stage a reopening', () => {
    expect(treeCommitKind(move('done', 'backlog'), stageOf)).toBe('reopened');
  });

  it('calls a move to another board a board move', () => {
    expect(treeCommitKind(move('backlog', 'other-backlog', ['s10', 's11']), stageOf)).toBe(
      'boardMoved',
    );
  });

  it('calls any other move a stage move', () => {
    expect(treeCommitKind(move('backlog', 'doing'), stageOf)).toBe('moved');
  });

  it('draws a created or cloned task as its first commit, and not the follow-up event', () => {
    expect(treeCommitKind(entry('task.created'), stageOf)).toBe('created');
    expect(treeCommitKind(entry('task.cloned'), stageOf)).toBe('created');
    expect(treeCommitKind(entry('followup.created'), stageOf)).toBeNull();
  });

  it('leaves out a new round of the chain: the delivery and its branch already show it', () => {
    expect(treeCommitKind(entry('task.chain_round_started'), stageOf)).toBeNull();
  });

  it('leaves out a reopening’s reason: the move out of the done stage already draws the reopen', () => {
    expect(treeCommitKind(entry('task.reopened'), stageOf)).toBeNull();
  });

  it('keeps assignee changes apart from the other details', () => {
    expect(treeCommitKind(entry('task.assigned'), stageOf)).toBe('assignee');
    expect(treeCommitKind(entry('task.unassigned'), stageOf)).toBe('assignee');
    expect(treeCommitKind(entry('task.updated', { after: { title: 'x' } }), stageOf)).toBe(
      'detail',
    );
    expect(treeCommitKind(entry('attachment.created'), stageOf)).toBe('detail');
  });
});

describe('treeCommits', () => {
  const items = [
    entry('task.created'),
    entry('followup.created'),
    entry('task.assigned'),
    entry('comment.copied'),
    entry('attachment.created'),
    entry('task.updated', { after: { title: 'x' } }),
    move('backlog', 'done'),
  ];

  it('shows every commit under Tudo, oldest first, without the follow-up event', () => {
    expect(treeCommits(items, stageOf, 'all').map((commit) => commit.entry.type)).toEqual([
      'task.created',
      'task.assigned',
      'comment.copied',
      'attachment.created',
      'task.updated',
      'task.moved',
    ]);
  });

  it('keeps the chain under any chip, and lets the chip pick the comments, files and fields', () => {
    expect(treeCommits(items, stageOf, 'files').map((commit) => commit.entry.type)).toEqual([
      'task.created',
      'task.assigned',
      'attachment.created',
      'task.moved',
    ]);
    expect(treeCommits(items, stageOf, 'stages').map((commit) => commit.kind)).toEqual([
      'created',
      'assignee',
      'delivered',
    ]);
  });

  it('gives each commit a key of its own, also when a copy shows on two tasks', () => {
    const copy = entry('comment.copied');
    const keys = treeCommits([copy, { ...copy, taskNumber: 101 }], stageOf, 'all').map(
      (commit) => commit.key,
    );
    expect(new Set(keys).size).toBe(2);
  });
});
