// Simular (plan 2026-12-03, batch 1): runs a rule — saved or still being edited — against one task
// the person picks, exactly as the worker would run it, inside a transaction that is always rolled
// back. Nothing is written, no event goes out, and the answer says what each action would do.
import type { Db } from '@rr/db';
import {
  newId,
  type Actor,
  type PersonalAutomationBody,
  type PersonalAutomationSimulateResponse,
} from '@rr/shared';
import { evaluateRule, type ActionOutcome } from './personal-automation-apply.js';
import { personalAutomationOwner } from './personal-automation-records.js';
import { visibleTaskByNumber } from './tasks.js';

/** Thrown inside the transaction to undo it; carries the answer out. */
class SimulationFinished extends Error {
  constructor(readonly response: PersonalAutomationSimulateResponse) {
    super('simulation rolled back');
  }
}

const outcomeWords = {
  changed: 'would_change',
  unchanged: 'no_change',
  skipped: 'skipped',
} as const;

function toSimulated(action: ActionOutcome) {
  return {
    position: action.position,
    kind: action.kind,
    outcome: outcomeWords[action.outcome],
    reason: action.reason,
  };
}

/**
 * What `rule` would do to the task numbered `taskNumber`, as `actor` (its owner). A task the actor
 * cannot see is `not_found`, as everywhere.
 */
export async function simulatePersonalAutomation(
  db: Db,
  actor: Actor,
  now: Date,
  rule: PersonalAutomationBody,
  taskNumber: number,
): Promise<PersonalAutomationSimulateResponse> {
  personalAutomationOwner(actor);
  const task = await visibleTaskByNumber(db, actor, taskNumber);
  // A made-up id: a rule being drafted has none, and nothing here is kept.
  const ruleId = newId();
  try {
    await db.transaction(async (tx) => {
      const evaluation = await evaluateRule(
        tx,
        { actor, now, automationId: ruleId },
        { id: ruleId, conditions: rule.conditions, actions: rule.actions },
        task.id,
        newId(),
        () => {},
      );
      const response: PersonalAutomationSimulateResponse =
        evaluation.kind === 'ran'
          ? { conditionsMatch: true, actions: evaluation.actions.map(toSimulated) }
          : { conditionsMatch: false, actions: [] };
      throw new SimulationFinished(response);
    });
  } catch (error) {
    if (error instanceof SimulationFinished) return error.response;
    throw error;
  }
  throw new Error('simulation transaction ended without an answer');
}
