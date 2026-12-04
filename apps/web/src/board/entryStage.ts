// The column a task goes to when nobody picks one: a new task, a clone or a bulk move to another
// board with no Etapa chosen. It is the board's Backlog; since 2026-12-03 the Backlog can be
// removed, and then it is the board's first open column. The server picks the same one for
// `POST /tasks` without `stageId` (`lockTargetStage` in apps/api/src/commands/tasks.ts), and a
// board always keeps an open column (`removeStage` in apps/api/src/commands/boards.ts).
import type { StageResponse } from '@rr/shared';
import { isDoneStage } from './doneColumns.js';

type EntryCandidate = Pick<StageResponse, 'id' | 'isFixed' | 'timeBehaviour'>;

export function entryStageId(stages: readonly EntryCandidate[]): string | null {
  const backlog = stages.find((stage) => stage.isFixed);
  if (backlog) return backlog.id;
  const firstOpen = stages.find((stage) => !isDoneStage(stage));
  return firstOpen?.id ?? null;
}
