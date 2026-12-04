// The rules behind the new-task form's Fluxo column (docs/design/new-task/new-task.html, approved
// by the owner 2026-12-04): picking the Tipo picks the flow the board's automations give it.
// - `flowOfType`: the path a type follows on this board, for "Qual o trabalho?": the steps of its
//   chain rule (spec §22), a "Criar em outro quadro" rule (cross-board-chain.md), or only this task;
// - `otherBoardSteps`: the tasks those rules will create on other boards, shown after the chain;
// - `typesToOffer`: the types "Qual o trabalho?" lists for a search;
// - `hoursSummary`: what the sprint's Capacidade will count from what the form holds.
// Kept apart from the components so the rules can be tested alone.
import {
  foldedForSearch,
  type BoardAutomationResponse,
  type ChainRuleResponse,
  type TaskTypeResponse,
  type TaskTypeWorkKind,
} from '@rr/shared';
import { isHiddenType } from '../settings/listFilter.js';

export type TypeFlow =
  /** The board's chain rule for the type: this task, then each follow-up, by type name. */
  | { kind: 'chain'; stepNames: string[] }
  /** A rule creates a task on another board: this task, then what it creates there. */
  | { kind: 'otherBoard'; stepNames: string[]; boardName: string | null }
  | { kind: 'alone' };

/** The enabled "Criar em outro quadro" rules that act on tasks of this type. */
function otherBoardRulesOf(
  typeId: string,
  automations: readonly BoardAutomationResponse[],
): BoardAutomationResponse[] {
  return automations.filter(
    (rule) =>
      rule.isEnabled &&
      rule.rows.length > 0 &&
      (rule.taskTypeId === null || rule.taskTypeId === typeId),
  );
}

/** A chain rule names the steps; failing that, the first rule that creates on another board. */
export function flowOfType(
  type: TaskTypeResponse,
  rules: readonly ChainRuleResponse[],
  automations: readonly BoardAutomationResponse[],
): TypeFlow {
  const chain = rules.find((rule) => rule.triggerTypeId === type.id)?.followups ?? [];
  if (chain.length > 0) {
    return { kind: 'chain', stepNames: [type.name, ...chain.map((step) => step.typeName)] };
  }
  const otherBoardRule = otherBoardRulesOf(type.id, automations)[0];
  if (otherBoardRule) {
    return {
      kind: 'otherBoard',
      stepNames: [type.name, ...otherBoardRule.rows.map((row) => row.typeName)],
      boardName: otherBoardRule.targetToday?.name ?? null,
    };
  }
  return { kind: 'alone' };
}

export type OtherBoardStep = {
  key: string;
  typeName: string;
  /** Where the rule would create it today; null when nowhere yet. */
  boardName: string | null;
  /** The column of this board whose entry starts the rule; null when it is not known. */
  stageName: string | null;
};

/**
 * The tasks the board's "Criar em outro quadro" rules will create from a task of this type. Their
 * person and hours are agreed later, in the task's Planejamento, so the form only shows them.
 */
export function otherBoardSteps(
  typeId: string,
  automations: readonly BoardAutomationResponse[],
  stages: readonly { id: string; name: string }[],
): OtherBoardStep[] {
  return otherBoardRulesOf(typeId, automations).flatMap((rule) =>
    rule.rows.map((row) => ({
      key: `${rule.id}:${row.typeId}`,
      typeName: row.typeName,
      boardName: rule.targetToday?.name ?? null,
      stageName: stages.find((stage) => stage.id === rule.triggerStageId)?.name ?? null,
    })),
  );
}

/**
 * The types to choose from: those with a flow on this board first, since they are the board's
 * own work, then the rest; each group in the order given. Hidden types are never offered.
 */
export function typesToOffer(
  types: readonly TaskTypeResponse[],
  flows: ReadonlyMap<string, TypeFlow>,
  search: string,
): TaskTypeResponse[] {
  const wanted = foldedForSearch(search.trim());
  const matching = types.filter(
    (type) => !isHiddenType(type) && foldedForSearch(type.name).includes(wanted),
  );
  const hasFlow = (type: TaskTypeResponse) => (flows.get(type.id)?.kind ?? 'alone') !== 'alone';
  return [...matching.filter(hasFlow), ...matching.filter((type) => !hasFlow(type))];
}

type StepHours = { minutes: number | null; workKind: TaskTypeWorkKind | null };

export type HoursSummary = {
  /** This task's estimate: work in the sprint as soon as it exists. */
  nowMinutes: number;
  /** The chain's steps not created yet: the sprint balance counts their hours before they exist. */
  nextMinutes: number;
  /** Test work, which Capacidade sums apart from the sprint's hours. */
  apartMinutes: number;
  /** The steps, numbered from 1 (this task), that have no estimate yet. */
  missingSteps: number[];
};

/**
 * The hours as the sprint balance counts them (apps/api/src/capacity/sprint-balance.ts): a task's
 * estimate is the work of its people, or of nobody yet; a chain step not created yet counts its
 * hours (`max_duration_minutes`); test work is always apart.
 */
export function hoursSummary({
  thisTask,
  steps,
}: {
  thisTask: StepHours & { isOngoing: boolean };
  /** The chain's steps after this task, when the task follows the automation. */
  steps: readonly StepHours[];
}): HoursSummary {
  const summary: HoursSummary = {
    nowMinutes: 0,
    nextMinutes: 0,
    apartMinutes: 0,
    missingSteps: [],
  };
  const add = (hours: StepHours, part: 'nowMinutes' | 'nextMinutes') => {
    const minutes = hours.minutes ?? 0;
    if (hours.workKind === 'test') summary.apartMinutes += minutes;
    else summary[part] += minutes;
  };

  add(thisTask, 'nowMinutes');
  if (thisTask.minutes === null && !thisTask.isOngoing) summary.missingSteps.push(1);
  steps.forEach((step, index) => {
    add(step, 'nextMinutes');
    if (step.minutes === null) summary.missingSteps.push(index + 2);
  });
  return summary;
}
