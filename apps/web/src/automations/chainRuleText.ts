// The words of a chain rule on the board's Automações (owner request 2026-12-03, the Eu ›
// Automações look): the line on its card ("Revisar o código (até 2h) → Testar funcionalidade") and
// the "Em resumo" sentence under the editor. Plain functions, so they are tested alone.
import type { TaskTypeResponse } from '@rr/shared';
import type { TFunction } from 'i18next';
import type { RuleDraft, StepDraft } from './chainRulesDraft.js';

/** Stands for a part not chosen yet, as in the personal rules' summary. */
const NOT_CHOSEN = '…';

function typeName(types: readonly TaskTypeResponse[], typeId: string): string {
  return types.find((type) => type.id === typeId)?.name ?? NOT_CHOSEN;
}

/** "Revisar o código (até 2h)", or the name alone when the step has no limit. */
function stepText(t: TFunction, step: StepDraft, types: readonly TaskTypeResponse[]): string {
  const name = typeName(types, step.typeId);
  const duration = step.duration.trim();
  if (duration === '') return name;
  return t('automations.rules.stepWithLimit', { type: name, duration });
}

/** "a, b e c". */
function listText(t: TFunction, items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? NOT_CHOSEN;
  return t('columnRules.both', { first: items.slice(0, -1).join(', '), last: items.at(-1)! });
}

export function chainCardLine(
  t: TFunction,
  rule: RuleDraft,
  types: readonly TaskTypeResponse[],
): string {
  return rule.steps.map((step) => stepText(t, step, types)).join(' → ');
}

export function chainSummary(
  t: TFunction,
  rule: RuleDraft,
  types: readonly TaskTypeResponse[],
): { when: string; then: string } {
  const trigger = rule.triggerTypeId === '' ? NOT_CHOSEN : typeName(types, rule.triggerTypeId);
  const steps = rule.steps.map((step) => stepText(t, step, types));
  return {
    when: t('automations.rules.summaryWhen', { type: trigger }),
    then: t('automations.rules.summaryThen', { steps: listText(t, steps) }),
  };
}
