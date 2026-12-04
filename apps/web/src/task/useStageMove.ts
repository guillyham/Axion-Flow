// Moving the task from the task screen (the stage stepper, Reabrir). A move that reopens a finished
// task, out of a done stage into an open one, first asks why in the Reabrir dialog
// (ReopenPrompt.tsx); Cancelar moves nothing. Every other move goes straight to the server.
import { mayReopenTask, type BoardDetailResponse, type TaskResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { meQuery } from '../queries.js';
import { useAskReopen } from '../components/ReopenPrompt.js';
import { isReopening, openStages } from './stages.js';
import { taskRights } from './taskRights.js';
import type { TaskActions } from './useTaskActions.js';

export type StageMove = {
  /** To this stage of the board, asking the reason first when that reopens the task. */
  moveTo(stageId: string): Promise<void>;
  /** Reabrir: asks where it goes back to and why; null unless the viewer may move this finished
   * task (taskRights) and its board's stages are known. */
  reopen: (() => Promise<void>) | null;
};

export function useStageMove(
  task: TaskResponse,
  board: BoardDetailResponse | null,
  actions: TaskActions,
): StageMove {
  const askReopen = useAskReopen();
  const me = useQuery(meQuery).data;
  const mayReopen = me
    ? mayReopenTask(
        me.profile,
        me.id,
        task.assignees.map((person) => person.id),
      )
    : false;
  const stages = board?.stages ?? [];
  const nameOf = (stageId: string) => stages.find((stage) => stage.id === stageId)?.name ?? '';

  const moveTo = async (stageId: string) => {
    if (!isReopening(stages, task.stageId, stageId)) {
      actions.move(stageId);
      return;
    }
    const answer = await askReopen({
      checkBoard: true,
      taskNumber: task.number,
      fromStageName: nameOf(task.stageId),
      to: { stage: { id: stageId, name: nameOf(stageId) } },
    });
    if (answer) actions.move(answer.stageId, answer.reason, answer.boardId);
  };

  const choices = openStages(stages);
  // The open stage right before the done ones: where work is usually picked up again.
  const lastOpen = choices.at(-1);
  const reopen = async () => {
    if (!lastOpen) return;
    const answer = await askReopen({
      checkBoard: true,
      taskNumber: task.number,
      fromStageName: nameOf(task.stageId),
      to: { choices, defaultStageId: lastOpen.id },
    });
    if (answer) actions.move(answer.stageId, answer.reason, answer.boardId);
  };

  const rights = taskRights(task);
  const canReopen =
    mayReopen && rights.isLockedUntilReopened && rights.canWorkOnBoard && lastOpen !== undefined;
  return { moveTo, reopen: canReopen ? reopen : null };
}
