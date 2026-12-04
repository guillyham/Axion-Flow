// The stages around a task's current one (the stage stepper's back and forward buttons), the
// stage a delivery goes to, and the stages a finished task can be reopened into.
import type { StageResponse } from '@rr/shared';

export function stageNeighbours(
  stages: readonly StageResponse[],
  currentId: string,
): { previous: StageResponse | null; next: StageResponse | null } {
  const index = stages.findIndex((stage) => stage.id === currentId);
  if (index === -1) return { previous: null, next: null };
  return { previous: stages[index - 1] ?? null, next: stages[index + 1] ?? null };
}

/**
 * Where "Entregar tarefa" moves a task: the board's first `done` stage that is not aborted (an
 * aborted stage is for dropped work, spec §22), if it has one. The API's `tasks.deliver` agrees.
 */
export function deliveryStage(stages: readonly StageResponse[]): StageResponse | null {
  return stages.find((stage) => stage.timeBehaviour === 'done' && !stage.isAborted) ?? null;
}

/** The stages that are not `done`, in board order: where a finished task can go back to. */
export function openStages(stages: readonly StageResponse[]): StageResponse[] {
  return stages.filter((stage) => stage.timeBehaviour !== 'done');
}

/**
 * Whether moving from one stage to the other reopens the task: out of a `done` stage (delivered or
 * aborted) into one that is not. The API's `tasks.move` decides the same.
 */
export function isReopening(
  stages: readonly StageResponse[],
  fromStageId: string,
  toStageId: string,
): boolean {
  const from = stages.find((stage) => stage.id === fromStageId);
  const to = stages.find((stage) => stage.id === toStageId);
  return from?.timeBehaviour === 'done' && to !== undefined && to.timeBehaviour !== 'done';
}

/** Whether moving into the stage delivers the task (a `done` stage that is not aborted). */
export function isDeliveryStage(stages: readonly StageResponse[], stageId: string): boolean {
  const stage = stages.find((each) => each.id === stageId);
  return stage?.timeBehaviour === 'done' && !stage.isAborted;
}
