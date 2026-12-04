// Chain rules offer the next task only when a task is delivered to a done stage that is not the
// aborted one (spec §22). A board whose columns were all made "Não conta tempo" has rules that
// never fire (user report 2026-11-29), so Automações warns about it.
import type { ChainRuleResponse, StageResponse } from '@rr/shared';

export function lacksDeliveryStage(
  stages: readonly Pick<StageResponse, 'timeBehaviour' | 'isAborted'>[],
  rules: readonly Pick<ChainRuleResponse, 'triggerTypeId'>[],
): boolean {
  if (rules.length === 0) return false;
  return !stages.some((stage) => stage.timeBehaviour === 'done' && !stage.isAborted);
}
