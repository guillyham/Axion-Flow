// The step list each choice of a Tarefas encadeadas step's ⋯ menu sends (owner, 2026-12-10: "a per
// task option, set a stage ongoing and remove/add stage"). The server takes the whole list of steps
// still to be created, in order, so every choice is this list with one change: a step removed,
// moved up or down, made Contínua or not, or a new one added at the end ("+ Adicionar etapa").
// Created steps are a record and never part of the list, so a step cannot go above them.
import type { ChainFollowupResponse, TaskPlanningResponse } from '@rr/shared';
import type { PickerOption } from '../components/pickerSections.js';

/** One step still to be created, as `PUT /tasks/:number/chain-steps` takes it. */
export type EditableStep = { typeId: string; isOngoing: boolean };

/** What one menu choice does to a step. */
export type StepEdit =
  | { kind: 'remove' }
  | { kind: 'move'; by: -1 | 1 }
  | { kind: 'ongoing'; isOngoing: boolean }
  | { kind: 'add' };

const sameType = (first: string, second: string) => first.toUpperCase() === second.toUpperCase();

/** The steps after `edit` on the step of `typeId` (for `add`, the type added at the end). */
export function editedSteps<Step extends EditableStep>(
  steps: readonly Step[],
  typeId: string,
  edit: StepEdit,
): EditableStep[] {
  const index = steps.findIndex((step) => sameType(step.typeId, typeId));
  const list: EditableStep[] = steps.map(({ typeId: id, isOngoing }) => ({
    typeId: id,
    isOngoing,
  }));
  switch (edit.kind) {
    case 'add':
      return [...list, { typeId, isOngoing: false }];
    case 'remove':
      return list.filter((_, at) => at !== index);
    case 'ongoing':
      return list.map((step, at) => (at === index ? { ...step, isOngoing: edit.isOngoing } : step));
    case 'move':
      return movedStep(list, index, edit.by);
  }
}

/** The list with the step at `index` swapped with its neighbour; unchanged past either end. */
function movedStep(list: EditableStep[], index: number, by: -1 | 1): EditableStep[] {
  const other = index + by;
  if (index === -1 || other < 0 || other >= list.length) return list;
  const moved = [...list];
  [moved[index], moved[other]] = [moved[other]!, moved[index]!];
  return moved;
}

/** Whether the step may go up or down: not past the first or last step still to be created. */
export function stepMoves(steps: readonly EditableStep[], typeId: string) {
  const index = steps.findIndex((step) => sameType(step.typeId, typeId));
  return { canMoveUp: index > 0, canMoveDown: index !== -1 && index < steps.length - 1 };
}

/** The task's own steps still to be created, of its latest round, in order. */
export function ownPendingSteps(followups: readonly ChainFollowupResponse[]): EditableStep[] {
  const latestRound = Math.max(0, ...followups.map((followup) => followup.round));
  return followups
    .filter((followup) => followup.round === latestRound && followup.task === null)
    .filter((followup) => followup.isTaskHidden !== true)
    .sort((first, second) => first.position - second.position)
    .map((followup) => ({ typeId: followup.typeId, isOngoing: followup.isOngoing }));
}

/** The steps a rule creates after its own task, by type id, as `planned-steps` takes them. */
export function ruleFollowupTypeIds(group: TaskPlanningResponse['groups'][number]): string[] {
  return group.rows.filter((row) => row.role === 'followup').map((row) => row.typeId);
}

/** The types "+ Adicionar etapa" offers: every one not already in the chain, by name. */
export function addableTypes(
  types: readonly PickerOption[],
  takenTypeIds: readonly string[],
): PickerOption[] {
  return types
    .filter((type) => !takenTypeIds.some((taken) => sameType(taken, type.id)))
    .map(({ id, name }) => ({ id, name }))
    .sort((first, second) => first.name.localeCompare(second.name, 'pt-BR'));
}
