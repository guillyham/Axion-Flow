// Eu's "Por etapa" (owner request 2026-12-10, "each task goes into their group"): the rows come
// grouped by stage (the server's `stage` order, then myTasks.ts sortTasks inside each stage), and
// each group gets a heading with the stage's name. Stage names repeat across boards (every board
// has its Backlog), so a heading names its board too when another group has a stage of the same
// name. TaskList.tsx draws them.
import type { StageResponse, TaskListRowResponse } from '@rr/shared';

/** What grouping needs of a row: its task, and its stage once the board's details are in. */
export type GroupableRow = { task: TaskListRowResponse; stage: StageResponse | null };

export type StageGroup<Row extends GroupableRow> = {
  stageId: string;
  /** Null while the stage's board is still loading. */
  stageName: string | null;
  /** Its board's name, only when another group's stage has the same name. */
  boardName: string | null;
  timeBehaviour: StageResponse['timeBehaviour'] | null;
  rows: Row[];
};

/** Stage names as people tell them apart: case and accents do not make another stage. */
const sameName = new Intl.Collator('pt-BR', { sensitivity: 'base' });

/** One group per run of rows in the same stage, in the rows' order. */
export function stageGroupsOf<Row extends GroupableRow>(
  rows: readonly Row[],
  boardNames: ReadonlyMap<string, string>,
): StageGroup<Row>[] {
  const groups: StageGroup<Row>[] = [];
  for (const row of rows) {
    const group = groups.at(-1);
    if (group !== undefined && group.stageId === row.task.stageId) group.rows.push(row);
    else groups.push(newGroup(row));
  }
  for (const group of groups) {
    const isNameShared = groups.some(
      (other) =>
        other !== group &&
        group.stageName !== null &&
        other.stageName !== null &&
        sameName.compare(other.stageName, group.stageName) === 0,
    );
    if (isNameShared) group.boardName = boardNameOf(group, boardNames);
  }
  return groups;
}

function newGroup<Row extends GroupableRow>(row: Row): StageGroup<Row> {
  return {
    stageId: row.task.stageId,
    stageName: row.stage?.name ?? null,
    boardName: null,
    timeBehaviour: row.stage?.timeBehaviour ?? null,
    rows: [row],
  };
}

function boardNameOf<Row extends GroupableRow>(
  group: StageGroup<Row>,
  boardNames: ReadonlyMap<string, string>,
): string | null {
  const boardId = group.rows[0]!.stage?.boardId ?? group.rows[0]!.task.boardId;
  return boardNames.get(boardId) ?? null;
}
