// The chain a new task will get (spec §22, changed 2026-11-28): the board's rule for the task's
// type decides it, and a type without a rule gets none. Per task, each step's title, hours and
// person can be changed before it is created.
import {
  followupBaseTitle,
  followupTag as sharedFollowupTag,
  type ChainRuleResponse,
} from '@rr/shared';
import { parseHoursInput } from '../time/hoursInput.js';

export type RuleStep = ChainRuleResponse['followups'][number];

export type FollowupEdits = Record<
  string,
  {
    title?: string;
    maxDurationMinutes?: number | null;
    durationText?: string;
    /** Who the step's task goes to when it is created; null or absent: nobody yet. */
    plannedAssigneeId?: string | null;
  }
>;

/** Keep the API's existing one-year follow-up limit when converting hours:minutes. */
export function parseFollowupDuration(text: string): number | null | 'invalid' {
  const minutes = parseHoursInput(text, 6);
  return typeof minutes === 'number' && minutes > 525600 ? 'invalid' : minutes;
}

function durationOf(step: RuleStep, edit: FollowupEdits[string] | undefined): number | null {
  if (edit?.durationText !== undefined) {
    const minutes = parseFollowupDuration(edit.durationText);
    // Invalid drafts remain visible in the field; canSave prevents submitting them.
    return minutes === 'invalid' ? null : minutes;
  }
  return edit?.maxDurationMinutes === undefined ? step.maxDurationMinutes : edit.maxDurationMinutes;
}

/**
 * What each step sends with the new task. A title goes only when the person typed one: an
 * untouched title is the server's (`[TAG] 9 - Título`, spec A8), which carries the main task's
 * number and follows later edits to its title. A person goes only when one was picked.
 */
export function followupDetails(chain: readonly RuleStep[], edits: FollowupEdits) {
  return chain.map((step) => {
    const edit = edits[step.typeId];
    return {
      typeId: step.typeId,
      ...(edit?.title === undefined ? {} : { title: edit.title }),
      maxDurationMinutes: durationOf(step, edit),
      ...(edit?.plannedAssigneeId ? { plannedAssigneeId: edit.plannedAssigneeId } : {}),
    };
  });
}

/** The hours a step will take as the form shows them: its edited text, or the rule's. */
export function stepMinutes(step: RuleStep, edits: FollowupEdits): number | null {
  return durationOf(step, edits[step.typeId]);
}

/** The generated title as the form shows it, with `numberLabel` ("nº") for the number to come. */
export function defaultFollowupTitle(step: RuleStep, mainTitle: string, numberLabel: string) {
  return `[${followupTag(step)}] ${numberLabel} - ${followupBaseTitle(mainTitle)}`;
}

export function chainOfType(
  rules: readonly ChainRuleResponse[],
  typeId: string | null,
): readonly RuleStep[] {
  if (typeId === null) return [];
  return rules.find((rule) => rule.triggerTypeId === typeId)?.followups ?? [];
}

/** The `[TAG]` of a follow-up's title, as the server writes it (A8; @rr/shared `followupTag`). */
export function followupTag(step: Pick<RuleStep, 'typeName' | 'shortName' | 'workKind'>): string {
  return sharedFollowupTag({
    name: step.typeName,
    shortName: step.shortName,
    workKind: step.workKind,
  });
}
