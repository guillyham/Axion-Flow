// The tasks a "Criar em outro quadro" rule will create from a task (its planned rows), and how
// Tarefas encadeadas words and orders them (owner's combined design, 2026-12-03;
// cross-board-chain.md §3): the task's own chain steps first, then the rule's steps that chain does
// not list. A step the rule creates has no manual Criar; it says where it is created ("nasce na
// Sprint 161", "seguinte em Sprint 161") and who does it.
import type { ChainFollowupResponse, TaskPlanningResponse } from '@rr/shared';
import type { TFunction } from 'i18next';

export type PlanningGroup = TaskPlanningResponse['groups'][number];
export type PlanningRow = PlanningGroup['rows'][number];

/** "nasce na Sprint 161" for the task the rule creates, "seguinte em Sprint 161" after it. */
export function planningRowNote(t: TFunction, group: PlanningGroup, row: PlanningRow): string {
  // Once created, the board it went to; before, where it would go today.
  const board = group.createdTask?.boardName ?? group.target?.name;
  if (row.role === 'created') {
    if (!board) return t('planning.createdRow');
    const isSprint = group.targetMode === 'current_sprint' && group.chosenBoardId === null;
    return isSprint
      ? t('planning.createdRowInSprint', { board })
      : t('planning.createdRowOnBoard', { board });
  }
  return board ? t('planning.followupRow', { board }) : t('planning.followupRowNoBoard');
}

/** A task a rule creates: the rule's group and its row there. */
export type RuleCreatedRow = { group: PlanningGroup; row: PlanningRow };

/** Every type a rule creates from the task, by type id (upper case); the first rule wins a type. */
export function rowsByType(
  planning: TaskPlanningResponse | undefined,
): Map<string, RuleCreatedRow> {
  const byType = new Map<string, RuleCreatedRow>();
  for (const group of planning?.groups ?? []) {
    for (const row of group.rows) {
      const typeId = row.typeId.toUpperCase();
      if (!byType.has(typeId)) byType.set(typeId, { group, row });
    }
  }
  return byType;
}

/**
 * One step of Tarefas encadeadas: a step of the task's own chain (with the rule's row when a rule
 * creates that type), or a step only the rule creates.
 */
export type ChainStepModel =
  | { kind: 'own'; followup: ChainFollowupResponse; planned: RuleCreatedRow | null }
  | { kind: 'rule'; planned: RuleCreatedRow };

/** The steps in order: the task's own chain, then the rule's steps that chain does not list. */
export function chainSteps(
  followups: readonly ChainFollowupResponse[],
  createdByRule: Map<string, RuleCreatedRow>,
): ChainStepModel[] {
  const ownTypes = new Set(followups.map((followup) => followup.typeId.toUpperCase()));
  const own: ChainStepModel[] = followups.map((followup) => ({
    kind: 'own',
    followup,
    planned: createdByRule.get(followup.typeId.toUpperCase()) ?? null,
  }));
  const ruleOnly: ChainStepModel[] = [...createdByRule.entries()]
    .filter(([typeId]) => !ownTypes.has(typeId))
    .map(([, planned]) => ({ kind: 'rule', planned }));
  return [...own, ...ruleOnly];
}

/** The planned hours of every row the rules create, each type once. */
export function plannedTotalMinutes(createdByRule: Map<string, RuleCreatedRow>): number {
  let total = 0;
  for (const { row } of createdByRule.values()) total += row.estimateMinutes ?? 0;
  return total;
}

/**
 * The rows still without hours, by type name, while their rule has not created its task. A
 * Contínua row has none on purpose (owner, 2026-12-10), so it is not missing any.
 */
export function rowsMissingHours(createdByRule: Map<string, RuleCreatedRow>): string[] {
  return [...createdByRule.values()]
    .filter(({ group }) => group.createdTask === null)
    .filter(({ row }) => row.estimateMinutes === null && !row.isOngoing)
    .map(({ row }) => row.typeName);
}
