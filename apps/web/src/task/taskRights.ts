// What the viewer may do on the task screen, from the task response's own flags: the one place the
// screen asks, so every control reads the same answer. The rules behind the flags are the server's:
// `canEdit` is who may edit (visibility.ts canEditTask, and Editar tarefas reaching the task),
// `isLocked` is when (a finished task, packages/db/src/editability.ts).
//
// - `canEditContent`: the title, description, Projeto, Tipo, dates and estimate. Locked for everyone
//   on a finished task (delivered or aborted) until it is reopened, and always for a follower
//   without "pode editar".
// - `canEdit`: what stays open on a finished task too: tags, Urgente, files.
// - `canWorkOnBoard`: what also needs the task's board (its stages, its people, time, Entregar), so
//   a follower with "pode editar" edits the task without those. It stays open on a finished task:
//   moving it out of the done stage is how it is reopened.
//
// Two things have a switch of their own besides: Apagar follows the task's `canDelete`
// (CardMenu.tsx), and choosing its people also takes Atribuir tarefas (useAssigning.ts).
import type { TaskResponse } from '@rr/shared';

export type TaskRights = {
  /** Tags, Urgente, files: open on a finished task too. */
  canEdit: boolean;
  /** Title, description, Projeto, Tipo, dates, estimate: closed while the task is finished. */
  canEditContent: boolean;
  /** Someone who could edit the content but for the task being finished: shows "Reabra para editar". */
  isLockedUntilReopened: boolean;
  /** Moving it (stages, Quadro, Entregar, Reabrir), Alocados, time, the chain. */
  canWorkOnBoard: boolean;
};

export function taskRights(
  task: Pick<TaskResponse, 'canEdit' | 'canOpenBoard' | 'isLocked'>,
): TaskRights {
  return {
    canEdit: task.canEdit,
    canEditContent: task.canEdit && !task.isLocked,
    isLockedUntilReopened: task.canEdit && task.isLocked,
    canWorkOnBoard: task.canEdit && task.canOpenBoard,
  };
}
