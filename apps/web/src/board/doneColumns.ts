// Done columns (Entregue) start collapsed into a narrow strip with the count (spec §27,
// done-closed.html); the person opens one and it stays open for them on every browser
// (`openDoneStages` in their preferences). An open done column says when each task was delivered.
import type { StageResponse, TaskCardResponse } from '@rr/shared';

export function isDoneStage(stage: Pick<StageResponse, 'timeBehaviour'>): boolean {
  return stage.timeBehaviour === 'done';
}

export function isCollapsed(stage: StageResponse, openDoneStages: readonly string[]): boolean {
  return isDoneStage(stage) && !openDoneStages.includes(stage.id);
}

/** The open done stages with `stageId` opened or closed; the others stay as they were. */
export function withDoneStageOpen(
  openDoneStages: readonly string[],
  stageId: string,
  open: boolean,
): string[] {
  const others = openDoneStages.filter((id) => id !== stageId);
  if (!open) return others;
  return openDoneStages.includes(stageId) ? [...openDoneStages] : [...others, stageId];
}

/**
 * When the task was delivered, for a done column's "entregue 25/11": the moment it entered its
 * done stage (`enteredStageAt` stays put while it is reordered within the column). Abortada counts
 * too (owner, 2026-12-09, task 16979), although spec §22 does not count dropped work as delivered
 * elsewhere. A task in an open stage has none.
 */
export function deliveredAt(
  task: Pick<TaskCardResponse, 'stageId' | 'enteredStageAt'>,
  stages: readonly StageResponse[],
): string | null {
  const stage = stages.find((candidate) => candidate.id === task.stageId);
  if (stage === undefined || !isDoneStage(stage)) return null;
  return task.enteredStageAt;
}
