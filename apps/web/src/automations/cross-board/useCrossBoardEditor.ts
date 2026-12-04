// Which "Criar em outro quadro" rule the builder shows and the draft of it, as Eu › Automações
// does (useAutomationEditor.ts): until the person picks one, the first rule (or a new one when there
// is none); picking another with unsaved changes waits for "Descartar" in the discard dialog.
import type { BoardAutomationResponse } from '@rr/shared';
import { useState } from 'react';
import { draftFromRule, emptyDraft, isSameDraft, type CrossBoardDraft } from './crossBoardDraft.js';

export type CrossBoardSelection = { kind: 'rule'; id: string } | { kind: 'new' };

type Editing = {
  selection: CrossBoardSelection;
  /** The draft as saved (or as a new rule starts), to tell unsaved changes and to discard them. */
  baseline: CrossBoardDraft;
  draft: CrossBoardDraft;
};

type Rules = readonly BoardAutomationResponse[];

function editingOf(selection: CrossBoardSelection, rules: Rules, defaultStem: string | null) {
  const rule = selection.kind === 'rule' ? rules.find((each) => each.id === selection.id) : null;
  const baseline = rule ? draftFromRule(rule) : emptyDraft(defaultStem);
  const shown: CrossBoardSelection = rule ? selection : { kind: 'new' };
  return { selection: shown, baseline, draft: baseline };
}

function firstSelection(rules: Rules): CrossBoardSelection {
  const first = rules[0];
  return first ? { kind: 'rule', id: first.id } : { kind: 'new' };
}

/** Whether `editing` still points at something: a rule deleted meanwhile does not. */
function stillShown(editing: Editing, rules: Rules): boolean {
  const selection = editing.selection;
  return selection.kind === 'new' || rules.some((rule) => rule.id === selection.id);
}

/** `defaultStem`: the family of sprint boards a new rule starts with ("Sprint"), if any. */
export function useCrossBoardEditor(rules: Rules, defaultStem: string | null) {
  const [chosen, setChosen] = useState<Editing | null>(null);
  const [pendingSelection, setPendingSelection] = useState<CrossBoardSelection | null>(null);
  const current =
    chosen && stillShown(chosen, rules)
      ? chosen
      : editingOf(firstSelection(rules), rules, defaultStem);
  const isDirty = !isSameDraft(current.baseline, current.draft);

  const show = (selection: CrossBoardSelection) => {
    setPendingSelection(null);
    setChosen(editingOf(selection, rules, defaultStem));
  };

  return {
    selection: current.selection,
    draft: current.draft,
    isDirty,
    pendingSelection,
    setDraft: (draft: CrossBoardDraft) => setChosen({ ...current, draft }),
    /** Shows another rule, or asks first when the draft has unsaved changes. */
    select: (selection: CrossBoardSelection) => {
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
    saved: (rule: BoardAutomationResponse) => {
      const saved = draftFromRule(rule);
      setChosen({ selection: { kind: 'rule', id: rule.id }, baseline: saved, draft: saved });
    },
    /** A card's switch changed the rule; the open draft follows, keeping its other edits. */
    enabledSaved: (rule: BoardAutomationResponse) => {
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
