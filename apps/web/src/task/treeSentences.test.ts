import type { HistoryEntryResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import type { TreeCommit, TreeCommitKind } from './treeCommits.js';
import { treeSentence, type TreeContext } from './treeSentences.js';

const context: TreeContext = {
  mainNumber: 100,
  titleOf: (number) => (number === 101 ? '[REV] 100 - Página de preços' : 'Página de preços'),
  stageName: (id) =>
    ({ s10done: 'Entregue', s10backlog: 'Backlog', s11backlog: 'Backlog' })[id] ?? '?',
  boardName: (id) => ({ s10: 'Sprint 10', s11: 'Sprint 11' })[id] ?? '?',
  personName: () => 'Márcio',
  typeName: () => 'Bug',
  projectName: () => 'Site',
  reopenReasonName: () => '?',
  day: () => '28/11',
};

const commit = (
  kind: TreeCommitKind,
  type: string,
  data: Record<string, unknown> = {},
  taskNumber = 100,
): TreeCommit => {
  const entry: HistoryEntryResponse = {
    id: 'e1',
    at: '2026-11-28T10:00:00.000Z',
    actor: null,
    type,
    data,
    taskNumber,
  };
  return { key: 'k', taskNumber, kind, entry };
};

describe('treeSentence', () => {
  it('says where a delivery went', () => {
    const delivered = commit('delivered', 'task.moved', {
      fromStageId: 's10backlog',
      toStageId: 's10done',
    });
    expect(treeSentence(delivered, context)).toEqual({
      key: 'delivered',
      values: { stage: 'Entregue' },
    });
  });

  it('says from where and to where a task was reopened', () => {
    const reopened = commit('reopened', 'task.moved', {
      fromStageId: 's10done',
      toStageId: 's10backlog',
    });
    expect(treeSentence(reopened, context)).toEqual({
      key: 'reopened',
      values: { from: 'Entregue', to: 'Backlog' },
    });
  });

  it('names both boards of a board move, and the stage it went to', () => {
    const moved = commit('boardMoved', 'task.moved', {
      fromStageId: 's10backlog',
      toStageId: 's11backlog',
      fromBoardId: 's10',
      toBoardId: 's11',
    });
    expect(treeSentence(moved, context)).toEqual({
      key: 'boardMoved',
      values: { from: 'Sprint 10', to: 'Sprint 11', stage: 'Backlog' },
    });
  });

  it('names a follow-up by its title on its first commit', () => {
    expect(treeSentence(commit('created', 'task.created', {}, 101), context)).toEqual({
      key: 'followupStarted',
      values: { title: '[REV] 100 - Página de preços' },
    });
  });

  it('says the rest as the list does', () => {
    expect(treeSentence(commit('created', 'task.created'), context)).toEqual({ key: 'created' });
    expect(treeSentence(commit('assignee', 'task.assigned', { userId: 'u' }), context)).toEqual({
      key: 'assigned',
      values: { person: 'Márcio' },
    });
  });
});
