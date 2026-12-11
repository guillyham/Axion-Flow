// A board's chain rules as its existing tasks meet them (chain-rule-merge.ts): what each rule gives
// now, and every limit it ever gave, read from `board.chain_rules_set`. The history is what tells a
// limit the rule gave from one a person set on the task, and a deleted rule, whose steps leave the
// tasks, from a type the board never had a rule for, whose tasks keep the steps they have.
import { boardChainRules, events, type Db, type Tx } from '@rr/db';
import { and, asc, eq } from 'drizzle-orm';
import type { RuleForTask } from './chain-rule-merge.js';
import type { StoredRule } from './chain-rules.js';

/** The rules of a board by trigger type id; a deleted one has no steps. */
export type ChainRulesOfBoard = Map<string, RuleForTask>;

/**
 * Reads them, the current rules first, so every limit of a rule read is in the history read after. A
 * command that writes by them holds the rules first (`holdChainRules`).
 */
export async function chainRulesOfBoard(db: Db | Tx, boardId: string): Promise<ChainRulesOfBoard> {
  const current = await db
    .select()
    .from(boardChainRules)
    .where(eq(boardChainRules.boardId, boardId))
    .orderBy(asc(boardChainRules.triggerTypeId), asc(boardChainRules.position));
  const saves = await db
    .select({ payload: events.payload })
    .from(events)
    .where(and(eq(events.entityId, boardId), eq(events.type, 'board.chain_rules_set')));

  const rules: ChainRulesOfBoard = new Map();
  const ruleOf = (triggerTypeId: string) => {
    const known: RuleForTask = rules.get(triggerTypeId) ?? { steps: [], limitsGiven: new Map() };
    rules.set(triggerTypeId, known);
    return known;
  };
  for (const { payload } of saves) {
    const { before, after } = payload as { before: StoredRule[]; after: StoredRule[] };
    for (const version of [...before, ...after]) {
      const rule = ruleOf(version.triggerTypeId);
      version.followups.forEach((step) => addLimit(rule, step.typeId, step.maxDurationMinutes));
    }
  }
  for (const { triggerTypeId, typeId, maxDurationMinutes } of current) {
    const rule = ruleOf(triggerTypeId);
    rule.steps.push({ typeId, maxDurationMinutes });
    addLimit(rule, typeId, maxDurationMinutes);
  }
  return rules;
}

function addLimit(rule: RuleForTask, typeId: string, maxDurationMinutes: number | null): void {
  const limits = rule.limitsGiven.get(typeId) ?? new Set();
  rule.limitsGiven.set(typeId, limits.add(maxDurationMinutes));
}

/**
 * The rule a task meets when it passes from one rule to another (another type, another board): the
 * steps of `next`, with the limits either gave, so one that `previous` gave is not taken for a
 * limit set on the task.
 */
export function passingTo(
  next: RuleForTask | undefined,
  previous: RuleForTask | undefined,
): RuleForTask {
  const passing: RuleForTask = { steps: next?.steps ?? [], limitsGiven: new Map() };
  for (const rule of [previous, next]) {
    for (const [typeId, limits] of rule?.limitsGiven ?? []) {
      limits.forEach((limit) => addLimit(passing, typeId, limit));
    }
  }
  return passing;
}
