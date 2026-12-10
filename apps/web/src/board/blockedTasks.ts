// A board's blocked tasks: its open tasks that miss a column rule, the board's "Bloqueadas" on
// the ⚠ of the tab strip (boardAlerts.ts). The server finds them (`GET /boards/:id/blocked-tasks`)
// and names the rules each misses, so a card's ⚠ can say why: "Bloqueada: para entrar em
// Entregue, falta anexo .sql" (owner request 2026-12-10). Plain functions, tested alone.
import type { BoardBlockedTasksResponse, ColumnRuleResponse } from '@rr/shared';
import type { TFunction } from 'i18next';
import { requirementText } from '../automations/columnRuleText.js';

/** The column rules each blocked task misses, by task id. A task that is not blocked is absent. */
export type BlockedTasks = Readonly<Record<string, readonly ColumnRuleResponse[]>>;

/** The server's answer as the cards read it: each blocked task with its rules in full. */
export function blockingRulesByTask(response: BoardBlockedTasksResponse): BlockedTasks {
  const ruleById = new Map(response.rules.map((rule) => [rule.id, rule]));
  const blocked: Record<string, ColumnRuleResponse[]> = {};
  for (const { taskId, ruleIds } of response.tasks) {
    const rules = ruleIds.flatMap((ruleId) => ruleById.get(ruleId) ?? []);
    if (rules.length > 0) blocked[taskId] = rules;
  }
  return blocked;
}

/** How many tasks are blocked: the ⚠'s "Bloqueadas". */
export function blockedTaskCount(blocked: BlockedTasks | undefined): number {
  return blocked === undefined ? 0 : Object.keys(blocked).length;
}

/**
 * "Bloqueada: para entrar em Entregue, falta anexo .sql; para entrar em Revisão, falta texto
 * “Changelog” na descrição": the card's ⚠ name and tooltip.
 */
export function blockedText(t: TFunction, rules: readonly ColumnRuleResponse[]): string {
  const reasons = rules.map((rule) =>
    t('card.blockedReason', {
      stage: rule.stageName,
      requirement: requirementText(t, rule.requirement),
    }),
  );
  return t('card.blockedBy', { reasons: reasons.join('; ') });
}
