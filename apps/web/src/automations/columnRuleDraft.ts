// A column rule while it is being written in Automações › Regras de colunas: the column, the
// extensions as typed (".sql, .zip"), and every type or the ones ticked. `bodyOf` turns it into
// what the server takes, or says what is still missing; the form keeps Salvar off until then.
import type { ColumnRuleBody, ColumnRuleResponse, ColumnRuleRequirementKind } from '@rr/shared';
import { parseExtensions } from './columnRuleText.js';

export type ColumnRuleDraft = {
  stageId: string;
  kind: ColumnRuleRequirementKind;
  requiredText: string;
  /** As typed: ".sql, .zip". */
  extensionsText: string;
  isForEveryType: boolean;
  /** The types ticked; used only when `isForEveryType` is off. */
  typeIds: string[];
};

export const emptyDraft: ColumnRuleDraft = {
  stageId: '',
  kind: 'attachment_extension',
  requiredText: '',
  extensionsText: '',
  isForEveryType: true,
  typeIds: [],
};

/** A saved rule, as the edit form starts it. */
export function draftOf(rule: ColumnRuleResponse): ColumnRuleDraft {
  return {
    stageId: rule.stageId,
    kind: rule.requirement.kind,
    requiredText: rule.requirement.kind === 'description_text' ? rule.requirement.text : '',
    extensionsText:
      rule.requirement.kind === 'attachment_extension'
        ? rule.requirement.extensions.join(', ')
        : '',
    isForEveryType: rule.taskTypes === null,
    typeIds: rule.taskTypes?.map((type) => type.id) ?? [],
  };
}

/** What still keeps the draft from being saved; the form shows the first that applies. */
export type DraftProblem = 'noColumn' | 'noExtension' | 'invalidExtensions' | 'noType' | 'noText';

export type DraftResult =
  { ok: true; body: ColumnRuleBody } | { ok: false; problem: DraftProblem; invalid: string[] };

export function bodyOf(draft: ColumnRuleDraft): DraftResult {
  const { extensions, invalid } = parseExtensions(draft.extensionsText);
  if (draft.stageId === '') return { ok: false, problem: 'noColumn', invalid };
  if (draft.kind === 'description_text' && !draft.requiredText.trim())
    return { ok: false, problem: 'noText', invalid: [] };
  if (draft.kind === 'attachment_extension' && invalid.length > 0)
    return { ok: false, problem: 'invalidExtensions', invalid };
  if (draft.kind === 'attachment_extension' && extensions.length === 0)
    return { ok: false, problem: 'noExtension', invalid };
  if (!draft.isForEveryType && draft.typeIds.length === 0) {
    return { ok: false, problem: 'noType', invalid };
  }
  return {
    ok: true,
    body: {
      stageId: draft.stageId,
      requirement:
        draft.kind === 'description_text'
          ? { kind: 'description_text', text: draft.requiredText.trim() }
          : { kind: 'attachment_extension', extensions },
      taskTypeIds: draft.isForEveryType ? null : draft.typeIds,
    },
  };
}

/** The draft with the type ticked or unticked. */
export function withTypeTicked(
  draft: ColumnRuleDraft,
  typeId: string,
  isTicked: boolean,
): ColumnRuleDraft {
  const others = draft.typeIds.filter((id) => id !== typeId);
  return { ...draft, typeIds: isTicked ? [...others, typeId] : others };
}
