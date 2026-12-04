// The builder's draft of one personal automation (Eu › Automações, plan 2026-12-03 batch 1): what a
// new rule starts with, how choosing a trigger keeps the draft valid, the default of each action,
// and what is still missing before Salvar. Plain functions, so they are tested without the screen.
//
// The draft has the shape the server takes (`personalAutomationBody`); a choice not made yet is an
// empty value (`''` for a column or person, `[]` for tags) that `draftProblems` names.
import {
  actorScopesFor,
  MAX_PERSONAL_AUTOMATION_ACTIONS,
  type PersonalAutomationAction,
  type PersonalAutomationActionKind,
  type PersonalAutomationBody,
  type PersonalAutomationResponse,
  type PersonalAutomationTrigger,
} from '@rr/shared';

export type AutomationDraft = PersonalAutomationBody;
export type AutomationConditions = AutomationDraft['conditions'];

/** What is still missing, in the order the builder shows it. */
export type DraftProblem =
  | { field: 'name' }
  | { field: 'triggerStage' }
  | { field: 'actions' }
  | { field: 'action'; number: number; missing: 'tags' | 'stage' | 'person' | 'comment' };

export const NO_CONDITIONS: AutomationConditions = {
  boardId: null,
  projectId: null,
  taskTypeId: null,
  stageId: null,
  tag: null,
  urgency: null,
  assignee: null,
  delivery: null,
};

/** "+ Nova": on, on my own play (the rule most people start with), nothing else chosen. */
export function emptyDraft(): AutomationDraft {
  return {
    name: '',
    description: '',
    isEnabled: true,
    trigger: 'timer_started',
    actorScope: 'me',
    triggerStageId: null,
    conditions: { ...NO_CONDITIONS },
    actions: [],
  };
}

/** A saved rule as the builder edits it: ids, dates and run counts are not the person's to edit. */
export function draftFromRule(rule: PersonalAutomationResponse): AutomationDraft {
  return {
    name: rule.name,
    description: rule.description,
    isEnabled: rule.isEnabled,
    trigger: rule.trigger,
    actorScope: rule.actorScope,
    triggerStageId: rule.triggerStageId,
    conditions: { ...rule.conditions },
    actions: rule.actions.map((action) => ({ ...action })),
  };
}

/**
 * The draft with another trigger. Its scope moves to one the trigger allows (play and pause are
 * always mine, a mention always someone else's), and only "Entrar na coluna" keeps a column:
 * the server refuses any other combination.
 */
export function withTrigger(
  draft: AutomationDraft,
  trigger: PersonalAutomationTrigger,
): AutomationDraft {
  const scopes = actorScopesFor(trigger);
  const actorScope = scopes.includes(draft.actorScope) ? draft.actorScope : scopes[0]!;
  const triggerStageId = trigger === 'task_moved_to_stage' ? draft.triggerStageId : null;
  return { ...draft, trigger, actorScope, triggerStageId };
}

/** A just-added action; "Atribuir" and "Tirar responsável" start with me, the usual case. */
export function newAction(
  kind: PersonalAutomationActionKind,
  meId: string,
): PersonalAutomationAction {
  switch (kind) {
    case 'add_tags':
    case 'remove_tags':
      return { kind, tagIds: [] };
    case 'move_to_stage':
      return { kind, stageId: '' };
    case 'assign':
    case 'unassign':
      return { kind, userId: meId };
    case 'set_due_date':
      return { kind, dayCount: 1 };
    case 'add_comment':
      return { kind, body: '' };
    default:
      return { kind };
  }
}

export function canAddAction(draft: AutomationDraft): boolean {
  return draft.actions.length < MAX_PERSONAL_AUTOMATION_ACTIONS;
}

/** The actions with the one at `index` swapped with its neighbour `offset` (-1 up, 1 down). */
export function movedAction(
  actions: readonly PersonalAutomationAction[],
  index: number,
  offset: -1 | 1,
): PersonalAutomationAction[] {
  const target = index + offset;
  const moved = [...actions];
  if (target < 0 || target >= actions.length) return moved;
  moved[index] = actions[target]!;
  moved[target] = actions[index]!;
  return moved;
}

/** The draft as compared for "Alterações não salvas": tags in any order are the same tags. */
function comparable(draft: AutomationDraft): string {
  const actions = draft.actions.map((action) =>
    'tagIds' in action ? { ...action, tagIds: [...action.tagIds].sort() } : action,
  );
  return JSON.stringify({ ...draft, actions });
}

export function isSameDraft(first: AutomationDraft, second: AutomationDraft): boolean {
  return comparable(first) === comparable(second);
}

/** What one action still needs, or null when it is complete. */
function missingInAction(
  action: PersonalAutomationAction,
): 'tags' | 'stage' | 'person' | 'comment' | null {
  switch (action.kind) {
    case 'add_tags':
    case 'remove_tags':
      return action.tagIds.length === 0 ? 'tags' : null;
    case 'move_to_stage':
      return action.stageId === '' ? 'stage' : null;
    case 'assign':
    case 'unassign':
      return action.userId === '' ? 'person' : null;
    case 'add_comment':
      return action.body.trim() === '' ? 'comment' : null;
    default:
      return null;
  }
}

/** What Salvar and Simular still need; an empty list when the draft is complete. */
export function draftProblems(draft: AutomationDraft): DraftProblem[] {
  const problems: DraftProblem[] = [];
  if (draft.name.trim() === '') problems.push({ field: 'name' });
  if (draft.trigger === 'task_moved_to_stage' && !draft.triggerStageId) {
    problems.push({ field: 'triggerStage' });
  }
  if (draft.actions.length === 0) problems.push({ field: 'actions' });
  draft.actions.forEach((action, index) => {
    const missing = missingInAction(action);
    if (missing) problems.push({ field: 'action', number: index + 1, missing });
  });
  return problems;
}
