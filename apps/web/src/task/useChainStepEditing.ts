// Saving what a Tarefas encadeadas step's ⋯ menu and "+ Adicionar etapa" change (owner,
// 2026-12-10), for this task only. A step of the task's own chain goes to `chain-steps` with the
// whole list of steps still to be created; a step a board rule creates goes to `planned-steps`
// (removed, added, moved) or, for Contínua, to its hours (`planned-estimates`), as Contínua is
// what the step has instead of hours.
import type { TaskPlanningResponse, TaskResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys } from '../queries.js';
import {
  editedSteps,
  ownPendingSteps,
  ruleFollowupTypeIds,
  type EditableStep,
  type StepEdit,
} from './chainStepEdits.js';

type PlanningGroup = TaskPlanningResponse['groups'][number];

/** Changes to the task's own chain: its steps still to be created, and how to change one. */
export function useOwnStepEditing(task: TaskResponse) {
  const client = useQueryClient();
  const steps = ownPendingSteps(task.chain.followups);
  const latestRound = Math.max(1, ...task.chain.followups.map((followup) => followup.round));
  const save = useMutation({
    mutationFn: (next: EditableStep[]) => api.setChainSteps(task.number, next),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.task(task.number) }),
  });
  return {
    steps,
    latestRound,
    isSaving: save.isPending,
    edit: (typeId: string, edit: StepEdit) => save.mutate(editedSteps(steps, typeId, edit)),
  };
}

/** Changes to the steps the task's board rules create: each rule's group on its own. */
export function useRuleStepEditing(taskNumber: number) {
  const client = useQueryClient();
  const saved = (planning: TaskPlanningResponse) => {
    ownWrites.rememberPlanningSaved(taskNumber);
    client.setQueryData(keys.taskPlanning(taskNumber), planning);
  };
  const saveSteps = useMutation({
    mutationFn: ({ group, typeIds }: { group: PlanningGroup; typeIds: string[] }) =>
      api.setPlannedSteps(taskNumber, group.automationId, typeIds),
    onSuccess: saved,
  });
  const saveOngoing = useMutation({
    mutationFn: ({ typeId, isOngoing }: { typeId: string; isOngoing: boolean }) =>
      api.setPlannedOngoing(taskNumber, typeId, isOngoing),
    onSuccess: saved,
  });

  const edit = (group: PlanningGroup, typeId: string, change: StepEdit) => {
    if (change.kind === 'ongoing') {
      saveOngoing.mutate({ typeId, isOngoing: change.isOngoing });
      return;
    }
    const next = editedSteps(ruleSteps(group), typeId, change);
    saveSteps.mutate({ group, typeIds: next.map((step) => step.typeId) });
  };
  return { isSaving: saveSteps.isPending || saveOngoing.isPending, edit, stepsOf: ruleSteps };
}

/** A rule's steps after its own task, as the menu counts its moves. */
function ruleSteps(group: PlanningGroup): EditableStep[] {
  const ongoingOf = new Map(group.rows.map((row) => [row.typeId.toUpperCase(), row.isOngoing]));
  return ruleFollowupTypeIds(group).map((typeId) => ({
    typeId,
    isOngoing: ongoingOf.get(typeId.toUpperCase()) ?? false,
  }));
}

export type OwnStepEditing = ReturnType<typeof useOwnStepEditing>;
export type RuleStepEditing = ReturnType<typeof useRuleStepEditing>;
