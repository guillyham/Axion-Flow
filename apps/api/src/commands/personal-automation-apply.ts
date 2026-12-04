// Runs one personal automation for one task, as its owner (plan 2026-12-03, batch 1; spec §7
// reactive rules). The worker calls `personalAutomations.apply` after the triggering event
// committed; Simular calls `evaluateRule` in a transaction it always rolls back.
//
// In one transaction: the rule and the task are read fresh, the conditions checked, each action
// run through the app's own command in a savepoint (a refused action is undone alone, with its
// reason), and the run is logged once (`personal_automation_runs`, unique per rule, event and
// task, so an event the worker sees twice runs the rule once).
import { canSee, personalAutomationRuns, tasks, type Tx } from '@rr/db';
import {
  AppError,
  newId,
  type PersonalAutomationActionKind,
  type PersonalAutomationRunOutcome,
  type PersonalAutomationSkipReason,
} from '@rr/shared';
import { and, eq } from 'drizzle-orm';
import { z, ZodError } from 'zod';
import { defineCommand, type CommandContext, type Emit } from './bus.js';
import { isLostRace } from './lost-race.js';
import { ActionNotApplicable, runAction } from './personal-automation-actions.js';
import { conditionsMatch, readTaskFacts } from './personal-automation-conditions.js';
import {
  personalAutomationOwner,
  readAutomationById,
  type StoredPersonalAutomation,
} from './personal-automation-records.js';

/** What one action did: changed the task, found nothing to change, or could not act. */
export type ActionOutcome = {
  position: number;
  kind: PersonalAutomationActionKind;
  outcome: 'changed' | 'unchanged' | 'skipped';
  reason: PersonalAutomationSkipReason | null;
};

export type RuleEvaluation =
  | { kind: 'task_gone' }
  | { kind: 'not_visible' }
  | { kind: 'conditions_unmet' }
  | { kind: 'ran'; actions: ActionOutcome[] };

/** The rule fields evaluation needs; a rule being edited in Simular has no id of its own yet. */
type RuleToRun = Pick<StoredPersonalAutomation, 'id' | 'conditions' | 'actions'>;

/**
 * Checks the rule's conditions on the task and runs its actions, passing their events to `emit`.
 * Errors that mean "lost a race" are rethrown so the whole command runs again; any other failure
 * of an action is that action's outcome.
 */
export async function evaluateRule(
  tx: Tx,
  ctx: CommandContext,
  rule: RuleToRun,
  taskId: string,
  triggerEventId: string,
  emit: Emit,
): Promise<RuleEvaluation> {
  const ownerId = personalAutomationOwner(ctx.actor);
  const task = await readTask(tx, ctx, taskId);
  if (!task) return { kind: 'task_gone' };
  if (!(await canSee('task', tx, ctx.actor, task.id))) return { kind: 'not_visible' };
  if (!conditionsMatch(rule.conditions, await readTaskFacts(tx, task), ownerId))
    return { kind: 'conditions_unmet' };

  const outcomes: ActionOutcome[] = [];
  for (const [position, action] of rule.actions.entries()) {
    // Read again before each action: the one before may have moved the task or changed it.
    const current = (await readTask(tx, ctx, task.id))!;
    const base = { position, kind: action.kind };
    try {
      const events = await tx.transaction((savepoint) =>
        runAction(action, {
          tx: savepoint,
          ctx,
          ownerId,
          automationId: rule.id,
          triggerEventId,
          task: current,
        }),
      );
      for (const event of events) emit(event);
      outcomes.push({
        ...base,
        outcome: events.length > 0 ? 'changed' : 'unchanged',
        reason: null,
      });
    } catch (error) {
      if (isLostRace(error)) throw error;
      outcomes.push({ ...base, outcome: 'skipped', reason: skipReasonOf(error) });
    }
  }
  return { kind: 'ran', actions: outcomes };
}

async function readTask(tx: Tx, ctx: CommandContext, taskId: string) {
  const [task] = await tx
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, ctx.actor.companyId)));
  return task ?? null;
}

/** Why an action could not act, in the words the run log and Simular use. */
function skipReasonOf(error: unknown): PersonalAutomationSkipReason {
  if (error instanceof ActionNotApplicable || error instanceof ZodError) return 'not_applicable';
  if (!(error instanceof AppError)) return 'failed';
  if (error.code === 'not_found') return 'not_visible';
  if (error.code === 'forbidden') return 'not_allowed';
  if (error.code === 'column_requirements_unmet') return 'column_rules';
  return 'not_applicable';
}

function runOutcome(actions: ActionOutcome[]): PersonalAutomationRunOutcome {
  if (actions.some((action) => action.outcome === 'changed')) return 'applied';
  if (actions.every((action) => action.outcome === 'skipped')) return 'skipped';
  return 'unchanged';
}

const ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);

/**
 * Runs the rule `automationId` for `taskId`, caused by `triggerEventId`, as the actor, who must be
 * the rule's owner (the worker runs it as them). Does nothing when the run already happened, the
 * rule is gone, switched off or someone else's, the task is gone or its conditions do not hold.
 * Otherwise logs the run (`personal_automation.ran`); a task the owner no longer sees is a run
 * where every action was skipped as `not_visible`.
 */
export const applyPersonalAutomation = defineCommand({
  name: 'personalAutomations.apply',
  input: z.strictObject({ automationId: ulid, taskId: ulid, triggerEventId: ulid }),
  async run(tx, ctx, input, io): Promise<PersonalAutomationRunOutcome | null> {
    const ownerId = personalAutomationOwner(ctx.actor);
    if (await alreadyRan(tx, input)) return null;
    const rule = await readAutomationById(tx, ctx.actor.companyId, input.automationId);
    if (!rule || !rule.isEnabled || rule.userId !== ownerId) return null;

    const evaluation = await evaluateRule(
      tx,
      ctx,
      rule,
      input.taskId,
      input.triggerEventId,
      io.emit,
    );
    if (evaluation.kind === 'task_gone' || evaluation.kind === 'conditions_unmet') return null;
    const actions =
      evaluation.kind === 'ran'
        ? evaluation.actions
        : rule.actions.map((action, position) => ({
            position,
            kind: action.kind,
            outcome: 'skipped' as const,
            reason: 'not_visible' as const,
          }));
    const outcome = runOutcome(actions);
    const skipped = actions.filter((action) => action.outcome === 'skipped');
    await tx.insert(personalAutomationRuns).values({
      id: newId(),
      companyId: ctx.actor.companyId,
      automationId: rule.id,
      taskId: input.taskId,
      triggerEventId: input.triggerEventId,
      outcome,
      skipReason: skipped[0]?.reason ?? null,
      skippedActionCount: skipped.length,
      ranAt: ctx.now,
    });
    io.emit({
      type: 'personal_automation.ran',
      entityType: 'personal_automation',
      entityId: rule.id,
      payload: {
        taskId: input.taskId,
        triggerEventId: input.triggerEventId,
        outcome,
        skippedActions: skipped.map(({ position, kind, reason }) => ({
          position,
          kind,
          reason: reason!,
        })),
      },
    });
    return outcome;
  },
});

async function alreadyRan(
  tx: Tx,
  input: { automationId: string; taskId: string; triggerEventId: string },
): Promise<boolean> {
  const [run] = await tx
    .select({ id: personalAutomationRuns.id })
    .from(personalAutomationRuns)
    .where(
      and(
        eq(personalAutomationRuns.automationId, input.automationId),
        eq(personalAutomationRuns.triggerEventId, input.triggerEventId),
        eq(personalAutomationRuns.taskId, input.taskId),
      ),
    );
  return run !== undefined;
}
