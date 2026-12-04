// Which rule the builder shows and the draft of it: until the person picks one, the first rule (or
// a new one when there is none); picking another while the draft has unsaved changes waits for
// "Descartar" in the discard dialog (`pendingSelection`), as board Configurações does.
import type { PersonalAutomationResponse } from '@rr/shared';
import { useState } from 'react';
import { draftFromRule, emptyDraft, isSameDraft, type AutomationDraft } from './automationDraft.js';

export type Selection = { kind: 'rule'; id: string } | { kind: 'new' };

type Editing = {
  selection: Selection;
  /** The draft as saved (or as a new rule starts), to tell unsaved changes and to discard them. */
  baseline: AutomationDraft;
  draft: AutomationDraft;
};

function editingOf(selection: Selection, rules: readonly PersonalAutomationResponse[]): Editing {
  const rule = selection.kind === 'rule' ? rules.find((each) => each.id === selection.id) : null;
  const baseline = rule ? draftFromRule(rule) : emptyDraft();
  return { selection: rule ? selection : { kind: 'new' }, baseline, draft: baseline };
}

function firstSelection(rules: readonly PersonalAutomationResponse[]): Selection {
  const first = rules[0];
  return first ? { kind: 'rule', id: first.id } : { kind: 'new' };
}

/** Whether `editing` still points at something: a rule deleted meanwhile does not. */
function stillShown(editing: Editing, rules: readonly PersonalAutomationResponse[]): boolean {
  const selection = editing.selection;
  return selection.kind === 'new' || rules.some((rule) => rule.id === selection.id);
}

export function useAutomationEditor(rules: readonly PersonalAutomationResponse[]) {
  const [chosen, setChosen] = useState<Editing | null>(null);
  const [pendingSelection, setPendingSelection] = useState<Selection | null>(null);
  const current =
    chosen && stillShown(chosen, rules) ? chosen : editingOf(firstSelection(rules), rules);
  const isDirty = !isSameDraft(current.baseline, current.draft);

  const show = (selection: Selection) => {
    setPendingSelection(null);
    setChosen(editingOf(selection, rules));
  };

  return {
    selection: current.selection,
    draft: current.draft,
    isDirty,
    pendingSelection,
    setDraft: (draft: AutomationDraft) => setChosen({ ...current, draft }),
    /** Shows another rule, or asks first when the draft has unsaved changes. */
    select: (selection: Selection) => {
      if (isDirty) setPendingSelection(selection);
      else show(selection);
    },
    /** "Descartar" in the discard dialog: goes where the person was going. */
    discardAndContinue: () => {
      if (pendingSelection) show(pendingSelection);
    },
    keepEditing: () => setPendingSelection(null),
    /** "Descartar" in the footer: back to the draft as saved. */
    discard: () => setChosen({ ...current, draft: current.baseline }),
    /** After Salvar: the saved rule is now the baseline. */
    saved: (rule: PersonalAutomationResponse) => {
      const saved = draftFromRule(rule);
      setChosen({ selection: { kind: 'rule', id: rule.id }, baseline: saved, draft: saved });
    },
    /** A card's switch saved the rule on or off; the open draft follows, keeping its other edits. */
    enabledSaved: (rule: PersonalAutomationResponse) => {
      if (current.selection.kind !== 'rule' || current.selection.id !== rule.id) return;
      setChosen({
        ...current,
        baseline: { ...current.baseline, isEnabled: rule.isEnabled },
        draft: { ...current.draft, isEnabled: rule.isEnabled },
      });
    },
    /** After Apagar: back to the first rule left. */
    deleted: () => setChosen(null),
  };
}
