// What a board's chain rule makes of one task's round (owner, 2026-12-11: a rule saved later
// reaches the tasks that exist already). The rule decides the steps and their order; what was
// decided on the task stays: steps created already, and each step's title, person, Contínua and
// hand-set limit. A pure function, so its cases are tested without a database. Reading the rule and
// writing the steps are in chain-rule-history.ts and chain-rule-follow.ts.
import type { ChainItemRow, ChainStep } from './chain.js';

/** A board's rule for one type, as a task meets it. Type ids as the database has them. */
export type RuleForTask = {
  /** The steps it gives now, in order; none when it was deleted. */
  steps: ChainStep[];
  /** Every limit the rule, in any version, gave each type: any other was set on the task. */
  limitsGiven: Map<string, Set<number | null>>;
};

/** A step of the round, created or still to be. */
export type RoundStep = Pick<
  ChainItemRow,
  | 'typeId'
  | 'maxDurationMinutes'
  | 'plannedTitle'
  | 'plannedAssigneeId'
  | 'isOngoing'
  | 'createdTaskId'
>;

/** A step still to be created, as it should be. Its title and person stay as they are. */
export type PendingStep = {
  typeId: string;
  maxDurationMinutes: number | null;
  isOngoing: boolean;
};

/**
 * The round's steps still to be created, as the rule wants them: the rule's, less those whose task
 * exists, then any the rule no longer has that somebody planned on this task.
 */
export function stepsUnderRule(round: readonly RoundStep[], rule: RuleForTask): PendingStep[] {
  const createdTypes = new Set(
    round.filter((step) => step.createdTaskId !== null).map((step) => step.typeId),
  );
  const pending = round.filter((step) => step.createdTaskId === null);
  const pendingByType = new Map(pending.map((step) => [step.typeId, step]));
  const ruleTypes = new Set(rule.steps.map((step) => step.typeId));

  const ofRule = rule.steps
    .filter((step) => !createdTypes.has(step.typeId))
    .map((step) => underRule(step, pendingByType.get(step.typeId), rule));
  const plannedOnTask = pending
    .filter((step) => !ruleTypes.has(step.typeId) && isPlannedOnTask(step, rule))
    .map(({ typeId, maxDurationMinutes, isOngoing }) => ({
      typeId,
      maxDurationMinutes,
      isOngoing,
    }));
  return [...ofRule, ...plannedOnTask];
}

/** A step of the rule, with what the task had decided for it. */
function underRule(
  step: ChainStep,
  current: RoundStep | undefined,
  rule: RuleForTask,
): PendingStep {
  const { typeId } = step;
  if (current?.isOngoing) return { typeId, maxDurationMinutes: null, isOngoing: true };
  const keepsOwnLimit = current !== undefined && !isLimitOfRule(current, rule);
  const maxDurationMinutes = keepsOwnLimit ? current.maxDurationMinutes : step.maxDurationMinutes;
  return { typeId, maxDurationMinutes, isOngoing: false };
}

function isLimitOfRule(step: RoundStep, rule: RuleForTask): boolean {
  return rule.limitsGiven.get(step.typeId)?.has(step.maxDurationMinutes) ?? false;
}

/** Whether somebody gave the step a title, a person, Contínua or a limit of its own on this task. */
function isPlannedOnTask(step: RoundStep, rule: RuleForTask): boolean {
  if (step.plannedTitle !== null || step.plannedAssigneeId !== null || step.isOngoing) return true;
  return step.maxDurationMinutes !== null && !isLimitOfRule(step, rule);
}
