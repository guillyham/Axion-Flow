// Eu's "Por etapa" draws a heading over each stage's rows (owner request 2026-12-10): the stage's
// name, and its board's when another group has a stage of the same name.
import type { StageResponse, TaskListRowResponse } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import { stageGroupsOf, type GroupableRow } from './stageGroups.js';

function stage(id: string, name: string, boardId: string): StageResponse {
  return { id, name, boardId, timeBehaviour: 'counting' } as StageResponse;
}

function row(
  number: number,
  stageOfRow: StageResponse | null,
  stageId = stageOfRow?.id,
): GroupableRow {
  return {
    task: { number, stageId: stageId ?? 'unknown' } as TaskListRowResponse,
    stage: stageOfRow,
  };
}

const boardNames = new Map([
  ['produto', 'Produto'],
  ['sprint', 'Sprint 10'],
]);

describe('stageGroupsOf', () => {
  it('puts each run of rows of one stage under one heading, in the rows’ order', () => {
    const backlog = stage('s1', 'Backlog', 'produto');
    const doing = stage('s2', 'Fazendo', 'produto');
    const groups = stageGroupsOf([row(1, backlog), row(2, backlog), row(3, doing)], boardNames);

    expect(groups.map((group) => group.rows.map((each) => each.task.number))).toEqual([
      [1, 2],
      [3],
    ]);
    expect(groups[0]).toMatchObject({ stageId: 's1', stageName: 'Backlog', boardName: null });
    expect(groups[1]).toMatchObject({ stageId: 's2', stageName: 'Fazendo', boardName: null });
  });

  it('names the board when two groups share a stage name, ignoring case and accents', () => {
    const groups = stageGroupsOf(
      [
        row(1, stage('s1', 'Revisão', 'produto')),
        row(2, stage('s2', 'Fazendo', 'produto')),
        row(3, stage('s3', 'revisao', 'sprint')),
      ],
      boardNames,
    );

    expect(groups.map((group) => group.boardName)).toEqual(['Produto', null, 'Sprint 10']);
  });

  it('a stage whose board is not loaded yet still has its group, with no name to show', () => {
    const groups = stageGroupsOf([row(1, null, 's9'), row(2, null, 's9')], boardNames);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ stageId: 's9', stageName: null, boardName: null });
  });
});
