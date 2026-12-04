// The "Criar em outro quadro" rule as the builder edits it (docs/design/automations/
// d-quadro-outros.html): the same fields the API takes (boardAutomationBody), with the pickers not
// chosen yet left null, what Salvar still needs, and the body to send once nothing is missing.
import {
  boardAutomationBody,
  boardAutomationPreviewRule,
  type BoardAutomationBody,
  type BoardAutomationPreviewRule,
  type BoardAutomationResponse,
} from '@rr/shared';

export type CrossBoardDraft = {
  name: string;
  isEnabled: boolean;
  triggerStageId: string | null;
  taskTypeId: string | null;
  targetMode: BoardAutomationBody['targetMode'];
  targetNameStem: string | null;
  targetBoardId: string | null;
  createdTypeId: string | null;
  missingEstimatePolicy: BoardAutomationBody['missingEstimatePolicy'];
};

/** A field Salvar (or Simular) still needs, as the problem list names it. */
export type CrossBoardProblem =
  'name' | 'triggerStageId' | 'targetNameStem' | 'targetBoardId' | 'createdTypeId';

/**
 * A new rule: on, for any type, to the current sprint of the boards named like `defaultStem`
 * ("Sprint" when the company has sprint boards), and created anyway when an estimate is missing
 * (the owner's answer 2, 2026-12-03).
 */
export function emptyDraft(defaultStem: string | null): CrossBoardDraft {
  return {
    name: '',
    isEnabled: true,
    triggerStageId: null,
    taskTypeId: null,
    targetMode: 'current_sprint',
    targetNameStem: defaultStem,
    targetBoardId: null,
    createdTypeId: null,
    missingEstimatePolicy: 'create_and_warn',
  };
}

export function draftFromRule(rule: BoardAutomationResponse): CrossBoardDraft {
  return {
    name: rule.name,
    isEnabled: rule.isEnabled,
    triggerStageId: rule.triggerStageId,
    taskTypeId: rule.taskTypeId,
    targetMode: rule.targetMode,
    targetNameStem: rule.targetNameStem,
    targetBoardId: rule.targetBoardId,
    createdTypeId: rule.createdTypeId,
    missingEstimatePolicy: rule.missingEstimatePolicy,
  };
}

export function isSameDraft(a: CrossBoardDraft, b: CrossBoardDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** What is still missing, in the order the builder shows the fields. */
export function draftProblems(draft: CrossBoardDraft): CrossBoardProblem[] {
  const problems: CrossBoardProblem[] = [];
  if (draft.name.trim() === '') problems.push('name');
  if (draft.triggerStageId === null) problems.push('triggerStageId');
  if (draft.targetMode === 'current_sprint' && draft.targetNameStem === null) {
    problems.push('targetNameStem');
  }
  if (draft.targetMode === 'fixed_board' && draft.targetBoardId === null) {
    problems.push('targetBoardId');
  }
  if (draft.createdTypeId === null) problems.push('createdTypeId');
  return problems;
}

/**
 * The body to send, or null while something is missing or the server would refuse it. Only the
 * chosen target's field travels: the other is sent as null.
 */
export function bodyOf(draft: CrossBoardDraft): BoardAutomationBody | null {
  if (draftProblems(draft).length > 0) return null;
  const isSprint = draft.targetMode === 'current_sprint';
  const parsed = boardAutomationBody.safeParse({
    ...draft,
    targetNameStem: isSprint ? draft.targetNameStem : null,
    targetBoardId: isSprint ? null : draft.targetBoardId,
  });
  return parsed.success ? parsed.data : null;
}

/**
 * The rule to ask where it would create ("Hoje: Sprint 161") and which tasks (the table of tasks
 * and estimates) while it is still being written. Only the target matters for where, so a missing
 * name or column is filled in with stand-ins, and a missing created type just means no tasks yet.
 * Null until the target is chosen. Never saved.
 */
export function previewBodyOf(
  draft: CrossBoardDraft,
  anyStageId: string | undefined,
): BoardAutomationPreviewRule | null {
  const triggerStageId = draft.triggerStageId ?? anyStageId ?? null;
  if (triggerStageId === null) return null;
  const isSprint = draft.targetMode === 'current_sprint';
  const parsed = boardAutomationPreviewRule.safeParse({
    ...draft,
    name: draft.name.trim() === '' ? '-' : draft.name,
    triggerStageId,
    targetNameStem: isSprint ? draft.targetNameStem : null,
    targetBoardId: isSprint ? null : draft.targetBoardId,
  });
  return parsed.success ? parsed.data : null;
}
