// The board's chain rules as the Automações screen edits them (spec §22, changed 2026-11-28):
// per trigger task type, the ordered follow-up types, each with a maximum duration typed as text.
// Pure functions, so the editing rules can be tested without a browser. The whole list is sent
// back with `PUT /boards/:id/chain-rules`, which replaces every rule of the board; the screen edits
// one rule at a time (owner request 2026-12-03), so the others go back as they are saved
// (`savedRulesWith`, `savedRulesWithout`).
import {
  FOLLOWUP_MAX_DURATION_MAX,
  MAX_TASK_FOLLOWUPS,
  type ChainRuleResponse,
  type PutChainRulesBody,
  type TaskTypeResponse,
} from '@rr/shared';
import { formatDuration, parseDuration } from '../task/duration.js';

/** One follow-up of a rule. `key` keeps React rows stable while the type changes. */
export type StepDraft = { key: string; typeId: string; duration: string };

export type RuleDraft = { key: string; triggerTypeId: string; steps: StepDraft[] };

let lastKey = 0;
function newKey(): string {
  lastKey += 1;
  return `draft-${lastKey}`;
}

export function draftsFromRules(rules: readonly ChainRuleResponse[]): RuleDraft[] {
  return rules.map((rule) => ({
    key: newKey(),
    triggerTypeId: rule.triggerTypeId,
    steps: rule.followups.map((step) => ({
      key: newKey(),
      typeId: step.typeId,
      duration: step.maxDurationMinutes === null ? '' : formatDuration(step.maxDurationMinutes),
    })),
  }));
}

/**
 * The types that can start a new rule: each type has at most one rule on a board, and a hidden
 * (archived) type is offered nowhere.
 */
export function triggerTypesLeft(
  drafts: readonly RuleDraft[],
  types: readonly TaskTypeResponse[],
): TaskTypeResponse[] {
  const taken = new Set(drafts.map((draft) => draft.triggerTypeId));
  return types.filter((item) => !item.isHidden && !taken.has(item.id));
}

/**
 * The types a step can be: never the trigger, each type once per chain, no hidden type.
 * `ownTypeId` is the step's current type, which stays in its own list even when hidden.
 */
export function stepTypesFor(
  rule: RuleDraft,
  types: readonly TaskTypeResponse[],
  ownTypeId?: string,
): TaskTypeResponse[] {
  const used = new Set(rule.steps.map((step) => step.typeId));
  return types.filter((item) => {
    if (item.id === rule.triggerTypeId) return false;
    if (item.id === ownTypeId) return true;
    return !item.isHidden && !used.has(item.id);
  });
}

/** A rule always has at least one follow-up (the API refuses an empty chain). */
export function addRule(
  drafts: readonly RuleDraft[],
  triggerTypeId: string,
  types: readonly TaskTypeResponse[],
): RuleDraft[] {
  const rule: RuleDraft = { key: newKey(), triggerTypeId, steps: [] };
  return [...drafts, addStep(rule, types)];
}

export function removeRule(drafts: readonly RuleDraft[], ruleKey: string): RuleDraft[] {
  return drafts.filter((draft) => draft.key !== ruleKey);
}

export function canAddStep(rule: RuleDraft, types: readonly TaskTypeResponse[]): boolean {
  return rule.steps.length < MAX_TASK_FOLLOWUPS && stepTypesFor(rule, types).length > 0;
}

/** Adds the first free type at the end of the chain; unchanged when none is left. */
export function addStep(rule: RuleDraft, types: readonly TaskTypeResponse[]): RuleDraft {
  if (!canAddStep(rule, types)) return rule;
  const next = stepTypesFor(rule, types)[0]!;
  return { ...rule, steps: [...rule.steps, { key: newKey(), typeId: next.id, duration: '' }] };
}

export function removeStep(rule: RuleDraft, stepKey: string): RuleDraft {
  return { ...rule, steps: rule.steps.filter((step) => step.key !== stepKey) };
}

export function updateStep(
  rule: RuleDraft,
  stepKey: string,
  changes: Partial<Omit<StepDraft, 'key'>>,
): RuleDraft {
  const steps = rule.steps.map((step) => (step.key === stepKey ? { ...step, ...changes } : step));
  return { ...rule, steps };
}

/** Moves the step at `index` one place up (-1) or down (+1); unchanged at either end. */
export function moveStep(rule: RuleDraft, index: number, offset: -1 | 1): RuleDraft {
  const target = index + offset;
  if (target < 0 || target >= rule.steps.length) return rule;
  const steps = [...rule.steps];
  const [moved] = steps.splice(index, 1);
  steps.splice(target, 0, moved!);
  return { ...rule, steps };
}

export type PutBodyResult =
  { ok: true; body: PutChainRulesBody } | { ok: false; invalidStepKey: string };

/** The `PUT` body, or the first step whose maximum duration cannot be read. */
export function putBody(drafts: readonly RuleDraft[]): PutBodyResult {
  const rules: PutChainRulesBody['rules'] = [];
  for (const draft of drafts) {
    const followups: { typeId: string; maxDurationMinutes: number | null }[] = [];
    for (const step of draft.steps) {
      const minutes = parseDuration(step.duration);
      const tooLong = typeof minutes === 'number' && minutes > FOLLOWUP_MAX_DURATION_MAX;
      if (minutes === 'invalid' || tooLong) return { ok: false, invalidStepKey: step.key };
      followups.push({ typeId: step.typeId, maxDurationMinutes: minutes });
    }
    rules.push({ triggerTypeId: draft.triggerTypeId, followups });
  }
  return { ok: true, body: { rules } };
}

/** Whether the edited rules differ from the saved ones, as text typed counts. */
export function hasChanges(
  drafts: readonly RuleDraft[],
  saved: readonly ChainRuleResponse[],
): boolean {
  const asText = (list: readonly RuleDraft[]) =>
    JSON.stringify(
      list.map((rule) => [
        rule.triggerTypeId,
        rule.steps.map((step) => [step.typeId, step.duration.trim()]),
      ]),
    );
  return asText(drafts) !== asText(draftsFromRules(saved));
}

/** A rule being created: no type yet, so no follow-up either. */
export function emptyRule(): RuleDraft {
  return { key: newKey(), triggerTypeId: '', steps: [] };
}

/**
 * The rule started by another type. A follow-up of that type is dropped (a chain never repeats its
 * trigger), and a rule left without follow-ups gets its first one, as `addRule` does.
 */
export function withTrigger(
  rule: RuleDraft,
  triggerTypeId: string,
  types: readonly TaskTypeResponse[],
): RuleDraft {
  const steps = rule.steps.filter((step) => step.typeId !== triggerTypeId);
  const changed = { ...rule, triggerTypeId, steps };
  return steps.length === 0 ? addStep(changed, types) : changed;
}

/** A rule's content as text, so two drafts compare as people see them. */
function ruleText(rule: RuleDraft): string {
  return JSON.stringify([
    rule.triggerTypeId,
    rule.steps.map((step) => [step.typeId, step.duration.trim()]),
  ]);
}

export function isSameRule(first: RuleDraft, second: RuleDraft): boolean {
  return ruleText(first) === ruleText(second);
}

/**
 * Every rule to send when one is saved: the saved ones, with `rule` in place of the one started by
 * `originalTriggerTypeId`, or after them when it is new (`null`).
 */
export function savedRulesWith(
  saved: readonly ChainRuleResponse[],
  originalTriggerTypeId: string | null,
  rule: RuleDraft,
): RuleDraft[] {
  const others = draftsFromRules(saved);
  const index = others.findIndex((each) => each.triggerTypeId === originalTriggerTypeId);
  if (index === -1) return [...others, rule];
  return others.map((each, position) => (position === index ? rule : each));
}

/** Every rule to send when the one started by `triggerTypeId` is deleted. */
export function savedRulesWithout(
  saved: readonly ChainRuleResponse[],
  triggerTypeId: string,
): RuleDraft[] {
  return draftsFromRules(saved).filter((each) => each.triggerTypeId !== triggerTypeId);
}
